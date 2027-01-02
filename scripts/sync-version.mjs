import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const ANDROID_GRADLE = path.join(ROOT, 'android/app/build.gradle');
const IOS_PBXPROJ = path.join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj');
const VERSION_DOCS = [
  'docs/SPEC_1_UI_ARCH.md',
  'docs/SPEC_2_DATA_EXEC.md',
  'docs/IMPLEMENTATION_PLAN.md',
  'docs/SPEC_MOBILE_IOS.md',
  'docs/MOBILE_IMPLEMENTATION_PLAN.md',
  'docs/GUIDE_WIN_ANDROID.md',
];

const DOC_VERSION_RE = /(\*\*현재 앱 버전:\*\*\s*`v)(\d+\.\d+\.\d+)(`)/;
const ANDROID_NAME_RE = /(versionName\s+")(\d+\.\d+\.\d+)(")/;
const ANDROID_CODE_RE = /(versionCode\s+)(\d+)/;
const IOS_MARKETING_RE = /(MARKETING_VERSION\s*=\s*)(\d+(?:\.\d+)+)(;)/g;
const IOS_BUILD_RE = /(CURRENT_PROJECT_VERSION\s*=\s*)(\d+)(;)/g;

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const bumpBuild = args.includes('--bump-build');
const setBuildIdx = args.indexOf('--set-build');
const setBuildValue = setBuildIdx >= 0 ? Number(args[setBuildIdx + 1]) : null;

if (setBuildIdx >= 0 && (!Number.isInteger(setBuildValue) || setBuildValue < 1)) {
  console.error('Error: --set-build requires a positive integer.');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
const version = typeof pkg.version === 'string' ? pkg.version.trim() : '';
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`Error: package.json version "${version}" must match X.Y.Z SemVer.`);
  process.exit(1);
}

const changes = [];
const drifts = [];

// 1. Read current native build numbers
const gradleRaw = readFileSync(ANDROID_GRADLE, 'utf-8');
const pbxRaw = readFileSync(IOS_PBXPROJ, 'utf-8');

const androidCodeMatch = gradleRaw.match(ANDROID_CODE_RE);
if (!androidCodeMatch) {
  console.error('Error: versionCode not found in android/app/build.gradle');
  process.exit(1);
}
const iosBuildMatches = [...pbxRaw.matchAll(IOS_BUILD_RE)];
if (iosBuildMatches.length === 0) {
  console.error('Error: CURRENT_PROJECT_VERSION not found in ios project.pbxproj');
  process.exit(1);
}

const currentAndroidCode = Number(androidCodeMatch[2]);
const currentIosBuilds = iosBuildMatches.map((m) => Number(m[2]));
let targetBuild = null;
if (setBuildValue !== null) {
  targetBuild = setBuildValue;
} else if (bumpBuild) {
  targetBuild = Math.max(currentAndroidCode, ...currentIosBuilds) + 1;
}

// 2. Android build.gradle
if (!ANDROID_NAME_RE.test(gradleRaw)) {
  console.error('Error: versionName not found in android/app/build.gradle');
  process.exit(1);
}
let nextGradle = gradleRaw.replace(ANDROID_NAME_RE, `$1${version}$3`);
if (targetBuild !== null) {
  nextGradle = nextGradle.replace(ANDROID_CODE_RE, `$1${targetBuild}`);
}
if (nextGradle !== gradleRaw) {
  if (checkOnly) {
    drifts.push('android/app/build.gradle');
  } else {
    writeFileSync(ANDROID_GRADLE, nextGradle, 'utf-8');
    changes.push('android/app/build.gradle');
  }
}

// 3. iOS project.pbxproj
const iosMarketingMatches = [...pbxRaw.matchAll(IOS_MARKETING_RE)];
if (iosMarketingMatches.length === 0) {
  console.error('Error: MARKETING_VERSION not found in ios project.pbxproj');
  process.exit(1);
}
let nextPbx = pbxRaw.replace(IOS_MARKETING_RE, `$1${version}$3`);
if (targetBuild !== null) {
  nextPbx = nextPbx.replace(IOS_BUILD_RE, `$1${targetBuild}$3`);
} else if (currentIosBuilds.some((n) => n !== currentAndroidCode)) {
  if (checkOnly) {
    drifts.push('ios/App/App.xcodeproj/project.pbxproj (CURRENT_PROJECT_VERSION mismatch)');
  }
}
if (nextPbx !== pbxRaw) {
  if (checkOnly) {
    drifts.push('ios/App/App.xcodeproj/project.pbxproj');
  } else {
    writeFileSync(IOS_PBXPROJ, nextPbx, 'utf-8');
    changes.push('ios/App/App.xcodeproj/project.pbxproj');
  }
}

// 4. Core docs/ files
for (const relPath of VERSION_DOCS) {
  const fullPath = path.join(ROOT, relPath);
  const raw = readFileSync(fullPath, 'utf-8');
  if (!DOC_VERSION_RE.test(raw)) {
    console.error(`Error: missing "**현재 앱 버전:** \`vX.Y.Z\`" marker in ${relPath}`);
    process.exit(1);
  }
  const next = raw.replace(DOC_VERSION_RE, `$1${version}$3`);
  if (next !== raw) {
    if (checkOnly) {
      drifts.push(relPath);
    } else {
      writeFileSync(fullPath, next, 'utf-8');
      changes.push(relPath);
    }
  }
}

if (checkOnly) {
  if (drifts.length > 0) {
    console.error(`Version drift detected (expected v${version}):\n- ${drifts.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`All version targets match v${version} (build ${currentAndroidCode}).`);
} else {
  const buildLabel = targetBuild !== null ? ` (build ${targetBuild})` : '';
  if (changes.length === 0) {
    console.log(`Already synced to v${version}${buildLabel}.`);
  } else {
    console.log(`Synced v${version}${buildLabel} to:\n- ${changes.join('\n- ')}`);
  }
}
