export type DockerResult = { code: number; stdout: string; stderr: string };

let viaSg = false;

function quote(arg: string): string {
  return "'" + arg.replace(/'/g, "'\\''") + "'";
}

async function exec(cmd: string[]): Promise<DockerResult> {
  try {
    const proc = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { code, stdout, stderr };
  } catch (err) {
    return { code: 127, stdout: "", stderr: err instanceof Error ? err.message : String(err) };
  }
}

function socketDenied(r: DockerResult): boolean {
  return r.code !== 0 && /permission denied/i.test(r.stderr) && /docker/i.test(r.stderr);
}

export async function docker(args: string[]): Promise<DockerResult> {
  if (!viaSg) {
    const r = await exec(["docker", ...args]);
    if (!socketDenied(r)) return r;
    viaSg = true;
  }
  return exec(["sg", "docker", "-c", ["docker", ...args].map(quote).join(" ")]);
}
