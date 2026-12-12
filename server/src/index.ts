import 'dotenv/config';
import app from './app.js';
import { pool } from './db.js';
import { seedCalculoData } from './seed.js';

const port = Number(process.env.PORT ?? 3000);

app.listen(port, '0.0.0.0', () => {
  console.log(`API salarioapp escuchando en el puerto ${port}`);
});

async function initializeDatabase() {
  try {
    await pool.query('SELECT 1');
    await seedCalculoData();
  } catch (error) {
    console.error(
      'No se pudo conectar a MySQL. La API sigue activa, pero los endpoints que usan la base de datos fallarán; el cálculo rápido está disponible.',
      error,
    );
  }
}

void initializeDatabase();
