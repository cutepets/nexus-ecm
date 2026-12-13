import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const androidDir = path.resolve(__dirname, '..', 'android');
const isWin = process.platform === 'win32';
const gradlew = path.join(androidDir, isWin ? 'gradlew.bat' : 'gradlew');

if (!existsSync(gradlew)) {
  console.error(`Gradle wrapper not found at ${gradlew}`);
  process.exit(1);
}

const env = { ...process.env };
if (!env.JAVA_HOME && existsSync('C:\\Dev2\\_tools\\jdk-17\\bin\\java.exe')) {
  env.JAVA_HOME = 'C:\\Dev2\\_tools\\jdk-17';
}
if (!env.ANDROID_HOME && existsSync('C:\\Android\\Sdk')) {
  env.ANDROID_HOME = 'C:\\Android\\Sdk';
  env.ANDROID_SDK_ROOT = 'C:\\Android\\Sdk';
}

const args = process.argv.slice(2);
const result = spawnSync(gradlew, args, {
  cwd: androidDir,
  env,
  stdio: 'inherit',
  shell: isWin,
});

process.exit(result.status ?? 1);
