// Genera el hash bcrypt para ADMIN_PASSWORD_HASH en backend/.env.
// Uso: npm run hash-password -- "tu-contraseña-larga"
import bcrypt from 'bcryptjs';

const password = process.argv[2];

if (!password || password.length < 8) {
  console.error('Uso: npm run hash-password -- "<contraseña de al menos 8 caracteres>"');
  process.exit(1);
}

const hash = await bcrypt.hash(password, 12);
console.log(hash);
