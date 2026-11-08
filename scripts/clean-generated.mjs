import { rm, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();

async function getDirSize(dirPath) {
  let total = 0;
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      try {
        if (entry.isDirectory()) {
          total += await getDirSize(fullPath);
        } else if (entry.isFile()) {
          const s = await stat(fullPath);
          total += s.size;
        }
      } catch {
        // Ignore individual file errors (e.g. locked or deeply nested)
      }
    }
  } catch {
    // Directory might not exist or be accessible
  }
  return total;
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const mb = bytes / (1024 * 1024);
  if (mb < 1000) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

async function cleanTarget(relativePath) {
  const target = path.resolve(root, relativePath);
  if (!target.startsWith(root + path.sep)) {
    throw new Error(`Refusing to remove path outside workspace: ${target}`);
  }

  const size = await getDirSize(target);
  if (size === 0) return 0;

  try {
    await rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    console.log(`[CLEANED] ${relativePath} (${formatBytes(size)})`);
    return size;
  } catch (err) {
    console.warn(`[WARNING] Could not fully remove ${relativePath}: ${err.message}`);
    return 0;
  }
}

async function findNodeModulesAndroidBuilds(mobileAppDir) {
  const nmPath = path.join(root, mobileAppDir, 'node_modules');
  const results = [];

  async function scan(currentDir, depth = 0) {
    if (depth > 4) return;
    try {
      const entries = await readdir(currentDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const subPath = path.join(currentDir, entry.name);

        if (entry.name === 'android') {
          // Check for 'build' and '.cxx' subdirectories under 'android'
          const buildDir = path.join(subPath, 'build');
          const cxxDir = path.join(subPath, '.cxx');
          results.push(path.relative(root, buildDir));
          results.push(path.relative(root, cxxDir));
        } else if (entry.name !== 'build' && entry.name !== '.cxx' && entry.name !== 'node_modules') {
          await scan(subPath, depth + 1);
        }
      }
    } catch {
      // Ignore unreadable dirs
    }
  }

  await scan(nmPath);
  return results;
}

async function main() {
  console.log('=== TOI UU DUNG LUONG BO NHO DU AN ===');
  console.log('Dang quet va don dep cac tep build/cache trung gian...');
  let totalBytesFreed = 0;

  // 1. Fixed build/cache directories
  const staticPaths = [
    'out',
    'packages/frontend/dist',
    'attendance/mobile-app/dist',
    'attendance/mobile-app/.expo',
    'attendance/employee-mobile-app/.expo',
    'uml-diagrams/out',
    'attendance/mobile-app/android/build',
    'attendance/mobile-app/android/app/build',
    'attendance/mobile-app/android/app/.cxx'
  ];

  for (const relPath of staticPaths) {
    totalBytesFreed += await cleanTarget(relPath);
  }

  // 2. Android build & .cxx artifacts hidden inside attendance/mobile-app/node_modules
  const nmAndroidPaths = await findNodeModulesAndroidBuilds('attendance/mobile-app');
  for (const relPath of nmAndroidPaths) {
    totalBytesFreed += await cleanTarget(relPath);
  }

  console.log('--------------------------------------------------');
  console.log(`HOAN TAT! Tong dung luong da giai phong: ${formatBytes(totalBytesFreed)}`);
}

main().catch(err => {
  console.error('Loi khi don dep:', err);
  process.exit(1);
});
