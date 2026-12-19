# sass2-check

Sass 2 came out on 16 December 2026. `/` no longer divides, and `lighten()`, `darken()`, `red()` and other
colour functions are gone. Some of that stops the build. Some of it does not: the text goes straight into your CSS and the
browser ignores it.

This tool compiles your Sass with version 1 and version 2 and shows what breaks and which CSS changes.

**Package index:** https://jesusborobia3.github.io/sass2-check/ has the same comparison for the npm packages that publish
Sass. Paste your `package.json` there to see yours.

## Use it

Node 20.19 or later. Run it where your `node_modules` is:

```
npx github:jesusborobia3/sass2-check              # every non-partial .scss and .sass here
npx github:jesusborobia3/sass2-check src/app.scss
npx github:jesusborobia3/sass2-check src --load-path styles --alias @=src
```

With `$w: 10px; .card { width: $w / 4; }` it prints:

```
CHANGES  a.scss (1)
         .card
           v1  width: 2.5px
           v2  width: 10px / 4
         lines to fix:
           a.scss:1  $w / 4  ("/" no longer divides: use math.div())
```

If your bundler injects Sass with `additionalData`, pass the same code with `--prepend`:

```sh
npx github:jesusborobia3/sass2-check src --alias @=src --prepend '@use "@/vars" as *;'
```

The snippet runs before each entry file. Imported files keep their own scope and line numbers.
Use the entry's syntax (omit the semicolon for indented `.sass` files).

Use `--ignore <path>` to exclude an entry file or directory from discovery.
Paths are relative to the current directory; repeat the option for multiple paths.
This does not affect how Sass resolves imports.

`--format json` and `--format github` are there for scripts and CI. `--format markdown` prints a table of the files that
break or change, with the first difference, and the GitHub Action adds it to the job summary. The exit code is 1 if
something breaks or changes.

## GitHub Action

```yaml
- uses: actions/checkout@v4
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- run: npm ci
- uses: jesusborobia3/sass2-check@v0
  with:
    paths: src
```

## What it does not do

- It uses the two Sass versions it ships with, not the one in your project.
- It does not read your bundler's config. `~package` works; other aliases need `--alias`, and variables injected with
  `additionalData` are not seen.
- It does not fix anything. The official [sass-migrator](https://sass-lang.com/documentation/cli/migrator/) rewrites code.
- Differences in spacing, comments and leading zeros are ignored, and so is a division inside `calc()`, which means the same.

## The index

A workflow runs every Thursday. It searches npm for packages with at least 2,000 downloads a week that publish Sass, installs each one without
its scripts, compiles the files that work on their own (80 at most) and compares the CSS. Only the three most downloaded
packages of each `@fontsource` scope are included, because they are all generated from one template.

"Loads" means that the package compiles but writes no CSS on its own. Its mixins are not called, so that is not proof that they work.

## Development

`npm ci && npm test`. The package probe is `node probe/probe.js 0 1 out.json <package>`.

The code was written by an AI agent. MIT licence.
