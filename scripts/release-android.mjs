import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const androidAppRoot = path.join(repoRoot, 'apps', 'android');
const androidDir = path.join(androidAppRoot, 'android');
const isWin = process.platform === 'win32';

const flavor = process.env.ANDROID_FLAVOR ?? 'nexusHr';
const flavorCap = flavor.charAt(0).toUpperCase() + flavor.slice(1);
const isPos = flavor === 'cutepetsPos';
const canonicalAppId = isPos ? 'cutepets-sapo' : 'nexus-ecm';
const filePrefix = isPos ? 'cutepets-pos' : 'cutepets-hr';
const publicDownloadBase =
  process.env.APK_DOWNLOAD_BASE_URL ??
  (isPos ? 'https://app.petshophanoi.com/downloads' : 'https://hr.petshophanoi.com/downloads');

const env = { ...process.env };
if (!env.JAVA_HOME && existsSync('C:\\Dev2\\_tools\\jdk-17\\bin\\java.exe')) {
  env.JAVA_HOME = 'C:\\Dev2\\_tools\\jdk-17';
}
if (!env.ANDROID_HOME && existsSync('C:\\Android\\Sdk')) {
  env.ANDROID_HOME = 'C:\\Android\\Sdk';
  env.ANDROID_SDK_ROOT = 'C:\\Android\\Sdk';
}

const defaultKeystoreProps = isPos
  ? 'C:\\Dev2\\_secrets\\android-keystores\\cutepets-pos-keystore.properties'
  : 'C:\\Dev2\\_secrets\\android-keystores\\cutepets-hr-keystore.properties';

if (!env.ANDROID_KEYSTORE_PROPS && !env.ANDROID_KEYSTORE_PATH && existsSync(defaultKeystoreProps)) {
  env.ANDROID_KEYSTORE_PROPS = defaultKeystoreProps;
}

const defaultGoogleServicesJson = isPos
  ? 'C:\\Dev2\\_secrets\\firebase\\cutepets-pos-google-services.json'
  : 'C:\\Dev2\\_secrets\\firebase\\google-services.json';
const googleServicesEnvKey = isPos ? 'CUTEPETS_POS_GOOGLE_SERVICES_JSON' : 'GOOGLE_SERVICES_JSON';
if (
  !env[googleServicesEnvKey] &&
  !env.NEXUS_HR_GOOGLE_SERVICES_JSON &&
  existsSync(defaultGoogleServicesJson)
) {
  env[googleServicesEnvKey] = defaultGoogleServicesJson;
}
const hasExternalGoogleServices = Boolean(
  env[googleServicesEnvKey] && existsSync(env[googleServicesEnvKey]),
);
console.log(
  `Firebase google-services.json (${flavor}): ${hasExternalGoogleServices ? 'attached from external path outside Git' : 'not present (safe no-op FCM mode)'}`,
);

if (!env.ANDROID_KEYSTORE_PROPS && !env.ANDROID_KEYSTORE_PATH) {
  console.error(
    'Missing release keystore configuration. Set ANDROID_KEYSTORE_PROPS (external path outside Git repo) or ANDROID_KEYSTORE_PATH/ANDROID_KEYSTORE_PASSWORD/ANDROID_KEY_ALIAS/ANDROID_KEY_PASSWORD.',
  );
  process.exit(1);
}

// 1. Sync lightweight face models & offline.html into assets
const syncRes = spawnSync(
  process.execPath,
  [path.join(androidAppRoot, 'scripts', 'sync-assets.mjs')],
  { cwd: androidAppRoot, env, stdio: 'inherit' },
);
if (syncRes.status !== 0) process.exit(syncRes.status ?? 1);

// 2. Build signed release APK
const gradlew = path.join(androidDir, isWin ? 'gradlew.bat' : 'gradlew');
const gradleRes = spawnSync(gradlew, [`assemble${flavorCap}Release`], {
  cwd: androidDir,
  env,
  stdio: 'inherit',
  shell: isWin,
});
if (gradleRes.status !== 0) process.exit(gradleRes.status ?? 1);

const apkOutputDir = path.join(androidDir, 'app', 'build', 'outputs', 'apk', flavor, 'release');
const apkPath = path.join(apkOutputDir, `app-${flavor}-release.apk`);
const outputMetaPath = path.join(apkOutputDir, 'output-metadata.json');

if (!existsSync(apkPath)) {
  console.error(`Expected release APK not found at: ${apkPath}`);
  process.exit(1);
}

const generatedFcmValuesPath = path.join(
  androidDir,
  'app',
  'build',
  'generated',
  'res',
  `process${flavorCap}ReleaseGoogleServices`,
  'values',
  'values.xml',
);
if (hasExternalGoogleServices) {
  if (!existsSync(generatedFcmValuesPath)) {
    console.error(
      `Expected Google Services generated resources not found at: ${generatedFcmValuesPath}`,
    );
    process.exit(1);
  }
  const valuesXml = readFileSync(generatedFcmValuesPath, 'utf8');
  if (
    !valuesXml.includes('name="google_app_id"') ||
    !valuesXml.includes('name="gcm_defaultSenderId"')
  ) {
    console.error(
      'Google Services values.xml is missing required Firebase keys (google_app_id / gcm_defaultSenderId).',
    );
    process.exit(1);
  }
  console.log(`Verified Firebase Google Services resources bundled for ${flavor} release.`);
}

// 3. Verify APK signature with apksigner
const sdkRoot = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || 'C:\\Android\\Sdk';
const apksignerCandidates = [
  path.join(sdkRoot, 'build-tools', '35.0.0', isWin ? 'apksigner.bat' : 'apksigner'),
  path.join(sdkRoot, 'build-tools', '34.0.0', isWin ? 'apksigner.bat' : 'apksigner'),
];
const apksigner = apksignerCandidates.find((candidate) => existsSync(candidate));
if (!apksigner) {
  console.error('apksigner not found under ANDROID_HOME/build-tools.');
  process.exit(1);
}

const verifyRes = spawnSync(apksigner, ['verify', '--verbose', '--print-certs', apkPath], {
  env,
  encoding: 'utf8',
  shell: isWin,
});
if (verifyRes.status !== 0) {
  console.error(verifyRes.stderr || verifyRes.stdout);
  process.exit(verifyRes.status ?? 1);
}
console.log(verifyRes.stdout.trim());

const expectedSigner = (env.EXPECTED_SIGNER_SHA256 ?? '').replace(/:/g, '').trim().toLowerCase();
if (expectedSigner) {
  const normalizedOutput = verifyRes.stdout.replace(/:/g, '').toLowerCase();
  if (!normalizedOutput.includes(expectedSigner)) {
    console.error('APK signer SHA-256 does not match EXPECTED_SIGNER_SHA256!');
    process.exit(1);
  }
}

// 4. Compute SHA-256, sizeBytes, and emit release artifacts into apps/android/dist-apk/
let versionName = '1.0.0';
let versionCode = 1;
if (existsSync(outputMetaPath)) {
  const parsed = JSON.parse(readFileSync(outputMetaPath, 'utf8'));
  const el = parsed?.elements?.[0];
  if (el?.versionName) versionName = String(el.versionName);
  if (el?.versionCode) versionCode = Number(el.versionCode);
}

const apkBuffer = readFileSync(apkPath);
const sha256 = createHash('sha256').update(apkBuffer).digest('hex');
const sizeBytes = statSync(apkPath).size;

const distDir = path.join(androidAppRoot, 'dist-apk');
mkdirSync(distDir, { recursive: true });
const targetApkName = `${filePrefix}-v${versionName}.apk`;
const targetApkPath = path.join(distDir, targetApkName);
copyFileSync(apkPath, targetApkPath);

const meta = {
  appId: canonicalAppId,
  platform: 'android',
  latestVersion: versionName,
  latestVersionCode: versionCode,
  minSupportedVersionCode: Number(env.MIN_SUPPORTED_VERSION_CODE ?? 1),
  forceUpdate: (env.FORCE_UPDATE ?? '').toLowerCase() === 'true',
  releaseNotes: (env.RELEASE_NOTES ?? 'Phiên bản Cutepets HR Android')
    .split('|')
    .map((item) => item.trim())
    .filter(Boolean),
  downloadUrl: `${publicDownloadBase.replace(/\/$/, '')}/${targetApkName}`,
  sha256,
  sizeBytes,
  publishedAt: new Date().toISOString(),
};

const metaPath = path.join(distDir, `${canonicalAppId}-meta.json`);
writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

console.log(`Release APK ready: ${targetApkPath}`);
console.log(`Metadata JSON ready: ${metaPath}`);
console.log(
  `Version: v${versionName} (code ${versionCode}), Size: ${sizeBytes} bytes, SHA-256: ${sha256}`,
);
