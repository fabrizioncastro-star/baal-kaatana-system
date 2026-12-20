import sqlite3 from 'sqlite3';
import fs from 'fs';
import path from 'path';
import { DATABASE_PATH as dbPath } from './env.js';

fs.mkdirSync(path.dirname(dbPath), { recursive: true });

const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Error opening database:', err);
  } else {
    console.log('Connected to SQLite database at:', dbPath);
    initializeDatabase();
  }
});

// La tabla services puede existir de una version anterior sin las columnas
// is_active/category (CREATE TABLE IF NOT EXISTS no las agrega retroactivamente).
const migrateServicesIsActive = () => {
  db.all('PRAGMA table_info(services)', (err, columns) => {
    if (err) return;
    if (!columns.some(col => col.name === 'is_active')) {
      db.run('ALTER TABLE services ADD COLUMN is_active BOOLEAN DEFAULT 1');
    }
    if (!columns.some(col => col.name === 'category')) {
      db.run('ALTER TABLE services ADD COLUMN category TEXT');
    }
  });
};

// Sueldos NO va aca: los sueldos tienen su propio kind ('sueldo') en expenses,
// con desglose por empleado. Esto es solo para Servicio/Otros (fijo u operativo).
const seedExpenseTypes = () => {
  db.get('SELECT COUNT(*) as count FROM expense_types', (err, row) => {
    if (err || row.count > 0) return;
    [['Luz', 'fijo'], ['Internet', 'fijo']].forEach(([name, category]) => {
      db.run('INSERT INTO expense_types (name, category) VALUES (?, ?)', [name, category]);
    });
  });
};

const migrateExpenseTypesCategory = () => {
  db.all('PRAGMA table_info(expense_types)', (err, columns) => {
    if (err) return;
    if (!columns.some(col => col.name === 'category')) {
      db.run("ALTER TABLE expense_types ADD COLUMN category TEXT NOT NULL DEFAULT 'operativo'", () => {
        db.run("UPDATE expense_types SET category = 'fijo' WHERE name IN ('Luz', 'Internet')");
      });
    }
  });
};

const migrateClientsVisits = () => {
  db.all('PRAGMA table_info(clients)', (err, columns) => {
    if (err) return;
    if (!columns.some(col => col.name === 'visits')) {
      db.run('ALTER TABLE clients ADD COLUMN visits INTEGER NOT NULL DEFAULT 0');
    }
    if (!columns.some(col => col.name === 'birthday')) {
      db.run('ALTER TABLE clients ADD COLUMN birthday TEXT');
    }
    if (!columns.some(col => col.name === 'email')) {
      db.run('ALTER TABLE clients ADD COLUMN email TEXT');
    }
    // Un DNI no puede repetirse entre dos clientes distintos (parcial: no
    // aplica a NULL, porque el DNI es opcional y varios clientes pueden no
    // tenerlo cargado todavia).
    const createDniIndex = () => {
      db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_dni ON clients(dni) WHERE dni IS NOT NULL');
    };
    // Igual que google_id: el indice solo se crea cuando la columna ya existe.
    // En una base nueva, crearlo antes del ALTER falla con "no such column: dni".
    if (!columns.some(col => col.name === 'dni')) {
      db.run('ALTER TABLE clients ADD COLUMN dni TEXT', createDniIndex);
    } else {
      createDniIndex();
    }
  });
};

// Cuenta de cliente para el portal publico (login con contraseña y/o Google).
// Un cliente puede existir sin cuenta (creado desde una cita o el panel
// admin) hasta que decide registrarse para gestionar sus citas.
const migrateClientsAuth = () => {
  db.all('PRAGMA table_info(clients)', (err, columns) => {
    if (err) return;
    const createGoogleIdIndex = () => {
      db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_google_id ON clients(google_id) WHERE google_id IS NOT NULL');
    };
    if (!columns.some(col => col.name === 'password_hash')) {
      db.run('ALTER TABLE clients ADD COLUMN password_hash TEXT');
    }
    if (!columns.some(col => col.name === 'google_id')) {
      // El indice solo se crea despues de confirmar que la columna ya existe
      // (crearlo antes causa "no such column" si la ALTER TABLE aun no corrio).
      db.run('ALTER TABLE clients ADD COLUMN google_id TEXT', createGoogleIdIndex);
    } else {
      createGoogleIdIndex();
    }
    // Contraseña temporal puesta por el admin: obliga a cambiarla al entrar.
    if (!columns.some(col => col.name === 'must_change_password')) {
      db.run('ALTER TABLE clients ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
    }
    // Versión de sesión: al cambiar o reiniciar la contraseña sube y los tokens viejos dejan de valer.
    if (!columns.some(col => col.name === 'token_version')) {
      db.run('ALTER TABLE clients ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0');
    }
    // Celulares peruanos guardados con 9 digitos pasan a 51 + 9 digitos, salvo que ese
    // numero ya exista en otra ficha (en ese caso se deja como esta para revisarlo a mano).
    db.run(`UPDATE clients SET phone_number = '51' || phone_number
            WHERE length(phone_number) = 9 AND phone_number NOT GLOB '*[^0-9]*'
              AND NOT EXISTS (SELECT 1 FROM clients c2 WHERE c2.phone_number = '51' || clients.phone_number)`);
  });
};

// Cuentas familiares: titular del familiar y solicitud pendiente de aceptar.
const migrateClientsFamily = () => {
  db.all('PRAGMA table_info(clients)', (err, columns) => {
    if (err) return;
    for (const name of ['family_holder_id', 'family_invite_from']) {
      if (!columns.some(col => col.name === name)) db.run(`ALTER TABLE clients ADD COLUMN ${name} INTEGER`);
    }
  });
};

// Para qué sirve cada enlace de un solo uso: activar la cuenta, cambiar la clave o el celular.
const migrateActivationPurpose = () => {
  db.all('PRAGMA table_info(account_activations)', (err, columns) => {
    if (err) return;
    if (!columns.some(col => col.name === 'purpose')) db.run("ALTER TABLE account_activations ADD COLUMN purpose TEXT NOT NULL DEFAULT 'activar'");
  });
};

// Marca de recordatorio enviado.
const migrateAppointmentsReminder = () => {
  db.all('PRAGMA table_info(appointments)', (err, columns) => {
    if (err) return;
    if (!columns.some(col => col.name === 'reminder_sent_at')) db.run('ALTER TABLE appointments ADD COLUMN reminder_sent_at TEXT');
  });
};

const migrateAppointmentsCourtesy = () => {
  db.all('PRAGMA table_info(appointments)', (err, columns) => {
    if (err) return;
    if (!columns.some(col => col.name === 'courtesy_item_id')) {
      db.run('ALTER TABLE appointments ADD COLUMN courtesy_item_id INTEGER');
    }
  });
};

const migrateAppointmentsPayment = () => {
  db.all('PRAGMA table_info(appointments)', (err, columns) => {
    if (err) return;
    if (!columns.some(col => col.name === 'payment_amount')) {
      db.run('ALTER TABLE appointments ADD COLUMN payment_amount REAL');
    }
    if (!columns.some(col => col.name === 'payment_method')) {
      db.run('ALTER TABLE appointments ADD COLUMN payment_method TEXT');
    }
  });
};

// Marca si la cita ya sumo su visita a la Tarjeta Baal (evita sumarla dos veces
// al cobrarla o editar el pago). Al crear la columna, las citas ya cobradas o
// completadas se marcan como contadas: su visita ya estaba en la tarjeta (se
// sumaba a mano), asi que no se vuelve a sumar al guardarlas de nuevo.
const migrateAppointmentsVisitCounted = () => {
  db.all('PRAGMA table_info(appointments)', (err, columns) => {
    if (err) return;
    if (columns.some(col => col.name === 'visit_counted')) return;
    db.run('ALTER TABLE appointments ADD COLUMN visit_counted INTEGER NOT NULL DEFAULT 0', () => {
      db.run(`
        UPDATE appointments SET visit_counted = 1
        WHERE client_id IS NOT NULL
          AND status != 'cancelled'
          AND (status = 'completed' OR (payment_amount IS NOT NULL AND payment_amount != ''))
      `);
    });
  });
};

const migrateProductSalesClient = () => {
  db.all('PRAGMA table_info(product_sales)', (err, columns) => {
    if (err) return;
    if (!columns.some(col => col.name === 'client_id')) {
      db.run('ALTER TABLE product_sales ADD COLUMN client_id INTEGER REFERENCES clients(id)');
    }
    if (!columns.some(col => col.name === 'commission_percent')) {
      db.run('ALTER TABLE product_sales ADD COLUMN commission_percent REAL NOT NULL DEFAULT 0');
    }
  });
};

const migrateInventorySalePrice = () => {
  db.all('PRAGMA table_info(inventory_items)', (err, columns) => {
    if (err) return;
    if (!columns.some(col => col.name === 'sale_price')) {
      db.run('ALTER TABLE inventory_items ADD COLUMN sale_price REAL NOT NULL DEFAULT 0');
    }
    if (!columns.some(col => col.name === 'barber_commission')) {
      db.run('ALTER TABLE inventory_items ADD COLUMN barber_commission REAL NOT NULL DEFAULT 0');
    }
    if (!columns.some(col => col.name === 'image_url')) {
      db.run('ALTER TABLE inventory_items ADD COLUMN image_url TEXT');
    }
  });
};

const seedLoyaltyRewards = () => {
  db.get('SELECT COUNT(*) as count FROM loyalty_rewards', (err, row) => {
    if (err || row.count > 0) return;
    db.run('INSERT INTO loyalty_rewards (visits_required, reward_description) VALUES (5, ?)', ['50% de descuento']);
    db.run('INSERT INTO loyalty_rewards (visits_required, reward_description) VALUES (10, ?)', ['Corte gratis']);
  });
};

const initializeDatabase = () => {
  db.serialize(() => {
    // Tabla de clientes. visits = visitas de la tarjeta de fidelizacion (0-9,
    // la tarjeta tiene 10 sellos). Se suma sola al cobrar una cita (ver
    // appointments.visit_counted); los cambios a mano quedan en visit_adjustments.
    db.run(`
      CREATE TABLE IF NOT EXISTS clients (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        phone_number TEXT UNIQUE NOT NULL,
        name TEXT,
        visits INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `, () => {
      migrateClientsVisits();
      migrateClientsAuth();
      migrateClientsFamily();
    });

    // Tabla de servicios
    db.run(`
      CREATE TABLE IF NOT EXISTS services (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        price REAL NOT NULL,
        duration_minutes INTEGER DEFAULT 30,
        description TEXT,
        category TEXT,
        is_active BOOLEAN DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `, () => migrateServicesIsActive());

    // Tabla de barberos
    db.run(`
      CREATE TABLE IF NOT EXISTS barbers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        phone TEXT,
        email TEXT,
        is_active BOOLEAN DEFAULT 1,
        photo_url TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Tabla de disponibilidad de barberos
    db.run(`
      CREATE TABLE IF NOT EXISTS barber_availability (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        barber_id INTEGER NOT NULL,
        day_of_week TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        FOREIGN KEY (barber_id) REFERENCES barbers(id),
        UNIQUE(barber_id, day_of_week)
      )
    `);

    // Tabla de citas
    // client_id es nullable: las citas presenciales sin ficha de cliente
    // usan walk_in_client_name en su lugar. source distingue bot vs walk_in.
    db.run(`
      CREATE TABLE IF NOT EXISTS appointments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER,
        walk_in_client_name TEXT,
        source TEXT DEFAULT 'bot',
        service_id INTEGER NOT NULL,
        barber_id INTEGER NOT NULL,
        appointment_date DATE NOT NULL,
        appointment_time TEXT NOT NULL,
        status TEXT DEFAULT 'pending',
        notes TEXT,
        courtesy_item_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (client_id) REFERENCES clients(id),
        FOREIGN KEY (service_id) REFERENCES services(id),
        FOREIGN KEY (barber_id) REFERENCES barbers(id),
        FOREIGN KEY (courtesy_item_id) REFERENCES inventory_items(id)
      )
    `, () => {
      migrateAppointmentsCourtesy();
      migrateAppointmentsPayment();
      migrateAppointmentsVisitCounted();
      migrateAppointmentsReminder();
    });

    // Tabla de items de inventario (insumos, no solo maquinas)
    // Sin precio de compra fijo: ese varia y se registra en cada egreso.
    // sale_price / barber_commission son fijos: precio al cliente y comision
    // del barbero cuando el producto se vende (no cuando se compra o se usa).
    db.run(`
      CREATE TABLE IF NOT EXISTS inventory_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        current_stock REAL NOT NULL DEFAULT 0,
        sale_price REAL NOT NULL DEFAULT 0,
        barber_commission REAL NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `, () => migrateInventorySalePrice());

    // Historial de entradas/salidas de stock
    db.run(`
      CREATE TABLE IF NOT EXISTS inventory_movements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id INTEGER NOT NULL,
        type TEXT NOT NULL,
        quantity REAL NOT NULL,
        note TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (item_id) REFERENCES inventory_items(id)
      )
    `);

    // Ventas de productos a clientes: descuenta stock, cuenta como ingreso,
    // y registra la comision del barbero que la vendio (definida como
    // porcentaje al momento de la venta, ver migrateProductSalesClient).
    db.run(`
      CREATE TABLE IF NOT EXISTS product_sales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        inventory_item_id INTEGER NOT NULL,
        barber_id INTEGER NOT NULL,
        quantity REAL NOT NULL,
        unit_price REAL NOT NULL,
        unit_commission REAL NOT NULL,
        total_amount REAL NOT NULL,
        total_commission REAL NOT NULL,
        sale_date DATE NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id),
        FOREIGN KEY (barber_id) REFERENCES barbers(id)
      )
    `, () => migrateProductSalesClient());

    // Reseñas del cliente sobre el barbero, una por cita (solo se puede
    // calificar una cita completada, y solo el cliente dueño de esa cita).
    db.run(`
      CREATE TABLE IF NOT EXISTS reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        appointment_id INTEGER NOT NULL UNIQUE,
        client_id INTEGER NOT NULL,
        barber_id INTEGER NOT NULL,
        rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
        comment TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (appointment_id) REFERENCES appointments(id),
        FOREIGN KEY (client_id) REFERENCES clients(id),
        FOREIGN KEY (barber_id) REFERENCES barbers(id)
      )
    `);

    // Tipos de egreso de servicio/otros (Luz, Internet...), ampliable desde el panel.
    // category: 'fijo' (recurrente, ej. alquiler) u 'operativo' (puntual, ej. reparaciones)
    db.run(`
      CREATE TABLE IF NOT EXISTS expense_types (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        category TEXT NOT NULL DEFAULT 'operativo'
      )
    `, () => { migrateExpenseTypesCategory(); seedExpenseTypes(); });

    // Egresos del negocio. kind = 'producto' (ligado a inventario, suma stock
    // al crearse) o 'servicio' (Luz, Internet, Sueldos, etc.)
    db.run(`
      CREATE TABLE IF NOT EXISTS expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        inventory_item_id INTEGER,
        quantity REAL,
        service_type TEXT,
        description TEXT,
        amount REAL NOT NULL,
        expense_date DATE NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (inventory_item_id) REFERENCES inventory_items(id)
      )
    `);

    // Hitos de la tarjeta de fidelizacion (ej: 5 visitas = 50% dscto)
    db.run(`
      CREATE TABLE IF NOT EXISTS loyalty_rewards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        visits_required INTEGER NOT NULL,
        reward_description TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `, () => seedLoyaltyRewards());

    // Historial de ajustes manuales de visitas (sellos corregidos desde el panel).
    // Cada ajuste guarda el motivo obligatorio y el valor antes y despues.
    db.run(`
      CREATE TABLE IF NOT EXISTS visit_adjustments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER NOT NULL,
        previous_visits INTEGER NOT NULL,
        new_visits INTEGER NOT NULL,
        reason TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (client_id) REFERENCES clients(id)
      )
    `);

    // Códigos para recuperar la contraseña por correo. Un cliente tiene como máximo
    // un código vigente: al pedir otro se borran los anteriores. code_hash es un HMAC del
    // código (nunca el código en claro); expires_at son milisegundos desde la época.
    db.run(`
      CREATE TABLE IF NOT EXISTS password_resets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER NOT NULL,
        code_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (client_id) REFERENCES clients(id)
      )
    `);

    // Enlaces de activación de cuenta que el admin genera al dar de alta un cliente.
    // Un enlace vigente por cliente; el token se guarda como HMAC, nunca en claro.
    db.run(`
      CREATE TABLE IF NOT EXISTS account_activations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id INTEGER NOT NULL,
        token_hash TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (client_id) REFERENCES clients(id)
      )
    `);
    migrateActivationPurpose();

    // Avisos de WhatsApp que esperan al bot de la laptop. Fechas en milisegundos.
    db.run(`
      CREATE TABLE IF NOT EXISTS whatsapp_outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        appointment_id INTEGER NOT NULL,
        phone TEXT NOT NULL,
        body TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        claimed_at INTEGER,
        sent_at INTEGER,
        failed_at INTEGER,
        attempts INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Insertar datos iniciales
    db.get(`
      SELECT COUNT(*) as count FROM services
    `, (err, row) => {
      if (err) return;
      if (row.count === 0) {
        console.log('Insertando datos iniciales...');
        insertInitialData();
      }
    });
  });
};

const insertInitialData = () => {
  // Servicios de demostración (precios ficticios)
  const services = [
    { name: 'Ritual de Barba', price: 30, duration: 30, category: 'BARBA' },
    { name: 'Perfilado de Barba', price: 10, duration: 10, category: 'BARBA' },
    { name: 'Perfilado de Ceja y Barba', price: 20, duration: 15, category: 'BARBA' },
    { name: 'Corte de Cabello', price: 40, duration: 45, category: 'CABELLO' },
    { name: 'Corte de Cabello y Ritual de Barba', price: 80, duration: 75, category: 'CABELLO' },
    { name: 'Corte de Cabello y Perfilado de Barba', price: 60, duration: 60, category: 'CABELLO' },
    { name: 'Ritual de Barba y Limpieza Gold Mask', price: 70, duration: 70, category: 'CABELLO' },
    { name: 'Corte de Cabello y Limpieza Gold Mask', price: 80, duration: 75, category: 'CABELLO' },
    { name: 'Corte de Cabello y Facial Premium', price: 80, duration: 85, category: 'CABELLO' },
    { name: 'Ritual de Barba, Corte y Limpieza Gold Mask', price: 90, duration: 90, category: 'CABELLO' },
    { name: 'Ondulación', price: 120, duration: 120, category: 'CABELLO' },
    { name: 'Ondulación y Corte de Cabello', price: 150, duration: 150, category: 'CABELLO' },
    { name: 'Alisado', price: 90, duration: 90, category: 'CABELLO' },
    { name: 'Ritual de Barba y Facial Premium', price: 70, duration: 70, category: 'SKIN CARE' },
    { name: 'Limpieza Facial "Black or Gold Mask"', price: 30, duration: 30, category: 'SKIN CARE' },
    { name: 'Limpieza Facial "Premium"', price: 40, duration: 40, category: 'SKIN CARE' },
    { name: 'Camuflado de Canas', price: 20, duration: 20, category: 'COLOR HAIR' },
    { name: 'Platinado', price: 180, duration: 180, category: 'COLOR HAIR' },
    { name: 'Color Fantasía', price: 120, duration: 120, category: 'COLOR HAIR' }
  ];

  services.forEach(service => {
    db.run(
      'INSERT INTO services (name, price, duration_minutes, category) VALUES (?, ?, ?, ?)',
      [service.name, service.price, service.duration, service.category]
    );
  });

  // Barberos de demostración
  const barbers = [
    { name: 'Barbero 1' },
    { name: 'Barbero 2' },
    { name: 'Barbero 3' },
    { name: 'Barbero 4' }
  ];

  // Horario de demostración
  const schedule = [
    { day: 'Monday', start: '10:00', end: '20:00' },
    { day: 'Tuesday', start: '10:00', end: '20:00' },
    { day: 'Wednesday', start: '10:00', end: '20:00' },
    { day: 'Thursday', start: '10:00', end: '20:00' },
    { day: 'Friday', start: '10:00', end: '20:00' },
    { day: 'Saturday', start: '10:00', end: '20:00' },
    { day: 'Sunday', start: '10:00', end: '19:00' }
  ];

  barbers.forEach(barber => {
    db.run(
      'INSERT INTO barbers (name) VALUES (?)',
      [barber.name],
      function(err) {
        if (err) return;

        schedule.forEach(({ day, start, end }) => {
          db.run(
            'INSERT INTO barber_availability (barber_id, day_of_week, start_time, end_time) VALUES (?, ?, ?, ?)',
            [this.lastID, day, start, end]
          );
        });
      }
    );
  });

  console.log('Datos iniciales insertados');
};

export default db;
