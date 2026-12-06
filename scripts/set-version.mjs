import { readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const jsonFiles = ["app/package.json", "desktop/package.json", "src-tauri/tauri.conf.json"];
const manifest = "src-tauri/Cargo.toml";
const lockfile = "src-tauri/Cargo.lock";
const manifestVersion = /(^\[package\]\r?\n[^[]*?^version\s*=\s*")([^"\r\n]+)(")/m;
const lockVersion = /(^\[\[package\]\]\r?\nname = "luminadesk"\r?\nversion = ")([^"\r\n]+)(")/m;

function validateVersion(version) {
  // Build metadata is an internal identifier and has no place in a release tag.
  const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
  const match = semver.exec(version);
  if (!match || match[4]?.split(".").some((part) => /^0\d+$/.test(part))) {
    throw new Error(`Invalid release SemVer: ${version}`);
  }
}

function readVersion(path, pattern) {
  const url = new URL(path, root);
  const contents = readFileSync(url, "utf8");
  if (pattern) {
    const match = pattern.exec(contents);
    if (!match) throw new Error(`Cannot locate LuminaDesk version in ${path}`);
    return {
      path,
      url,
      version: match[2],
      render: (version) => contents.replace(pattern, (_, prefix, _old, suffix) => prefix + version + suffix),
    };
  }
  const data = JSON.parse(contents);
  if (typeof data.version !== "string") throw new Error(`Missing version in ${path}`);
  return {
    path,
    url,
    version: data.version,
    render: (version) => JSON.stringify({ ...data, version }, null, 2) + "\n",
  };
}

try {
  const args = process.argv.slice(2);
  const check = args[0] === "--check";
  if (args.length < 1 || args.length > (check ? 2 : 1)) {
    throw new Error("Usage: node scripts/set-version.mjs <version> | --check [expected-version]");
  }
  const files = [
    ...jsonFiles.map((path) => readVersion(path)),
    readVersion(manifest, manifestVersion),
    readVersion(lockfile, lockVersion),
  ];
  const version = check ? (args[1] ?? files[0].version) : args[0];
  validateVersion(version);
  if (check) {
    const mismatches = files.filter((file) => file.version !== version);
    if (mismatches.length) {
      throw new Error(`Expected ${version}; found ${mismatches.map((file) => `${file.path}=${file.version}`).join(", ")}`);
    }
  } else {
    for (const file of files) {
      if (file.version !== version) writeFileSync(file.url, file.render(version));
    }
  }
  console.log(version);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
