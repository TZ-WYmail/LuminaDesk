import { readFileSync } from "node:fs";

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error("Pass the production release version, e.g. 1.6.11");
}
const lines = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8")
  .split(/\r?\n/);
const heading = `## ${version}`;
const starts = lines.flatMap((line, index) => line.trim() === heading ? [index] : []);
if (starts.length !== 1) throw new Error(`Expected exactly one changelog section: ${heading}`);
const start = starts[0] + 1;
const end = lines.findIndex((line, index) => index >= start && /^##\s/.test(line));
const notes = lines.slice(start, end < 0 ? undefined : end).join("\n").trim();
if (!notes) throw new Error(`Changelog section has no release notes: ${heading}`);
process.stdout.write(notes + "\n");
