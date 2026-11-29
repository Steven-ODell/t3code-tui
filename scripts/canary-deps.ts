// CI canary only: after `scripts/sync-upstream main`, installs the versions upstream itself uses
// for every package the vendored sources depend on. tercet's lockfile only knows the pinned tag.
//   bun scripts/canary-deps.ts <upstream checkout>
const upstream = process.argv[2];
if (!upstream) throw new Error("usage: bun scripts/canary-deps.ts <upstream checkout>");
const workspace = Bun.YAML.parse(await Bun.file(`${upstream}/pnpm-workspace.yaml`).text()) as {
  catalog?: Record<string, string>;
};
const wanted = new Map<string, string>();
for (const vendored of new Bun.Glob("vendor/t3/packages/*/package.json").scanSync(".")) {
  const folder = vendored.split(/[/\\]/).at(-2)!;
  const { dependencies = {} } = (await Bun.file(
    `${upstream}/packages/${folder}/package.json`,
  ).json()) as { dependencies?: Record<string, string> };
  for (const [name, spec] of Object.entries(dependencies)) {
    const version = spec === "catalog:" ? workspace.catalog?.[name] : spec;
    // Workspace links and URL specs are not installable from the registry.
    if (version && !version.includes(":")) wanted.set(name, version);
  }
}
const specs = [...wanted].map(([name, version]) => `${name}@${version}`);
console.log(`canary-deps: ${specs.join(" ")}`);
const add = Bun.spawnSync([process.execPath, "add", "--dev", ...specs], {
  stdout: "inherit",
  stderr: "inherit",
});
process.exit(add.exitCode);
