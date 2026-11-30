/**
 * Database Validation and Import CLI Runner
 * Spawns the Python validation engine (scripts/import_and_validate_db.py)
 * to import and audit data integrity for Mytholohiya.accdb.
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pythonScript = path.join(__dirname, 'import_and_validate_db.py');

const args = [pythonScript, ...process.argv.slice(2)];

// Use 'py' on Windows launcher or fallback to 'python'
const pyCmd = process.platform === 'win32' ? 'py' : 'python3';

const proc = spawn(pyCmd, args, { stdio: 'inherit' });

proc.on('error', (err) => {
  console.error(`Failed to execute Python process with command "${pyCmd}":`, err.message);
  process.exit(1);
});

proc.on('close', (code) => {
  process.exit(code ?? 0);
});
