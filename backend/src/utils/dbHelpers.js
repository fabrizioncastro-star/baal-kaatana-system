// Helper functions para trabajar con sqlite3 de forma asincrónica

export const dbRun = (db, sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) reject(err);
      else resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
};

export const dbGet = (db, sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

export const dbAll = (db, sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
};

// Ejecuta `work` dentro de una transaccion. Una sola conexion comparte todas
// las peticiones, asi que las transacciones se encadenan (una despues de otra)
// para que no se mezclen entre si. Si `work` lanza error, se revierte todo.
let transactionQueue = Promise.resolve();

export const runInTransaction = (db, work) => {
  const run = transactionQueue.then(async () => {
    await dbRun(db, 'BEGIN IMMEDIATE');
    try {
      const result = await work();
      await dbRun(db, 'COMMIT');
      return result;
    } catch (error) {
      await dbRun(db, 'ROLLBACK').catch(() => {});
      throw error;
    }
  });
  transactionQueue = run.catch(() => {});
  return run;
};
