import dotenv from 'dotenv';
dotenv.config();

/**
 * El código del portal es público: un JWT_SECRET por defecto permitiría a cualquiera
 * fabricar un token de administrador. Sin un secreto propio, el servidor no arranca.
 */
function requireSecret(name: string, minLength = 16): string {
  const value = process.env[name];
  if (!value || value === 'default-secret' || value.length < minLength) {
    throw new Error(
      `[config] Falta ${name} en server/.env (o es demasiado corto: minimo ${minLength} caracteres). ` +
      `Genere uno con: node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`,
    );
  }
  return value;
}

export const env = {
  PORT: parseInt(process.env.PORT || '3001', 10),
  JWT_SECRET: requireSecret('JWT_SECRET'),
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  CORS_ORIGIN: process.env.CORS_ORIGIN || 'http://localhost:8080',
  DATABASE_URL: process.env.DATABASE_URL || 'file:./dev.db',
  API_KEY: process.env.API_KEY || '',
};
