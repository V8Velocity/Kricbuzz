import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as inputStream, stdout as outputStream } from 'node:process';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../config/env.js';
import { createDatabase } from '../db/client.js';
import { provisionAdminUser } from '../services/authService.js';

interface ParsedCliArgs {
  email?: string;
  name?: string;
  password?: string;
  testDb: boolean;
  help: boolean;
}

export function parseProvisionAdminArgs(argv: string[]): ParsedCliArgs {
  const result: ParsedCliArgs = {
    testDb: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (arg === '--test') {
      result.testDb = true;
    } else if (arg === '--email') {
      result.email = argv[++i];
    } else if (arg === '--name') {
      result.name = argv[++i];
    } else if (arg === '--password') {
      result.password = argv[++i];
    }
  }

  return result;
}

function printUsage(): void {
  console.log(`Usage: npm run admin:provision -- --email <email> --name <name> [--password <password>] [--test]

Provision or promote an admin user directly on the server database (no hard-coded credentials).
Credentials may also be provided via ADMIN_EMAIL, ADMIN_NAME, and ADMIN_PASSWORD environment variables,
or prompted interactively when run in a terminal.
`);
}

async function runCli(): Promise<void> {
  const args = parseProvisionAdminArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    process.exit(0);
  }

  let email = args.email ?? process.env.ADMIN_EMAIL;
  let name = args.name ?? process.env.ADMIN_NAME;
  let password = args.password ?? process.env.ADMIN_PASSWORD;

  if ((!email || !name || !password) && inputStream.isTTY) {
    const rl = readline.createInterface({ input: inputStream, output: outputStream });
    try {
      if (!email) {
        email = (await rl.question('Admin email: ')).trim();
      }
      if (!name) {
        name = (await rl.question('Admin display name: ')).trim();
      }
      if (!password) {
        password = await rl.question('Admin password (min 8 chars): ');
      }
    } finally {
      rl.close();
    }
  }

  if (!email || !name || !password) {
    console.error(
      '[admin:provision] Missing required fields. Provide --email, --name, and --password (or ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD).',
    );
    printUsage();
    process.exit(1);
  }

  const env = loadEnv();
  const connectionString = args.testDb ? env.TEST_DATABASE_URL : env.DATABASE_URL;
  const dbHandle = createDatabase(connectionString);

  try {
    const result = await provisionAdminUser(dbHandle.db, { email, name, password });
    // Never log password or hashes
    console.log(
      `[admin:provision] Admin ${result.action}: id=${result.user.id} email=${result.user.email} name="${result.user.name}" role=${result.user.role}`,
    );
  } finally {
    await dbHandle.close();
  }
}

const isMainModule =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  runCli()
    .then(() => process.exit(0))
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[admin:provision] Failed: ${message}`);
      process.exit(1);
    });
}
