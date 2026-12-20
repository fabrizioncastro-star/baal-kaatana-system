# Backups de la base de datos

El script `scripts/backup-db.js` copia la base (`DATABASE_PATH`, por defecto `db/barbershop.db`) a
`BACKUP_DIR` (por defecto `backups/`) como `barbershop-YYYY-MM-DD_HHmm.db`
(usando `VACUUM INTO`, seguro aunque el servidor esté corriendo) y conserva solo los **14 más recientes**.
En producción, las dos rutas deben apuntar fuera de la carpeta de la app.

## Ejecutar a mano

```powershell
cd "C:\ruta\al\proyecto\backend"
npm run backup
```

## Programarlo en el Programador de tareas de Windows

Comando para copiar (PowerShell, una sola línea; crea una tarea diaria a las 03:00):

```powershell
schtasks --% /Create /TN "Baal Kaatana - Backup BD" /SC DAILY /ST 03:00 /F /TR "\"node\" \"C:\ruta\al\proyecto\backend\scripts\backup-db.js\""
```

- Si `node` no se encuentra desde la tarea, usa la ruta completa (`where node` la muestra), por ejemplo `\"C:\Program Files\nodejs\node.exe\"`.
- Con backups diarios, los 14 conservados cubren dos semanas.
- Para probar la tarea sin esperar: `schtasks /Run /TN "Baal Kaatana - Backup BD"`.
- Para quitarla: `schtasks /Delete /TN "Baal Kaatana - Backup BD" /F`.

## Restaurar

Con el servidor detenido, copia el backup elegido sobre la base:

```powershell
Copy-Item "C:\ruta\al\proyecto\backend\backups\barbershop-2026-12-07_0300.db" "C:\ruta\al\proyecto\backend\db\barbershop.db" -Force
```

Los backups están en `.gitignore` (contienen datos de clientes): no los subas al repo.
