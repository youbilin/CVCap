import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const manifest = fileURLToPath(new URL('../rust/Cargo.toml', import.meta.url));

export function runCli(args) {
  return spawnSync('cargo', ['run', '--locked', '--manifest-path', manifest,
    '--bin', 'cvcap_cli', '--', ...args], { windowsHide: true });
}
