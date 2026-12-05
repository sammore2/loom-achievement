# Contributing to Loom Achievements & Quests

Thanks for your interest in improving Loom Achievements & Quests! This is a community addon for [Loom VTT](https://loomvtt.com), and contributions of every size are welcome: bug reports, ideas, translations, documentation and code.

By taking part you agree to follow our [Code of Conduct](CODE_OF_CONDUCT.md).

## Reporting bugs and requesting features

- Search the [existing issues](https://github.com/sammore2/loom-achievement/issues) first.
- Open a new issue with clear steps to reproduce (for bugs), the Loom VTT version and game system you use, and screenshots when they help.
- For feature ideas, explain the problem you want to solve before the solution you have in mind.

## Sending changes

1. Fork the repository and create a branch from `main`.
2. Keep each pull request focused on one change.
3. If your change adds visible text, add the keys to every language file in `lang/` (`en.json` and `pt-BR.json`).
4. Run the checks in `.dev/` before opening the pull request:
   ```bash
   node .dev/verify.mjs
   node .dev/verify-quests.mjs
   node .dev/verify-autotrigger.mjs
   node .dev/verify-quest-items.mjs
   ```
5. Open the pull request and describe what changed and why.

We use [Conventional Commits](https://www.conventionalcommits.org) for commit messages (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`).

## Translations

Each language is one JSON file in `lang/`, listed under `languages` in `addon.json`. To add a language, copy `lang/en.json`, translate the values (never the keys), and add an entry to `languages`.

## Releases

Maintainers release by pushing a tag like `v0.3.0`. The GitHub Action stamps the version into `addon.json`, builds the zip, publishes the GitHub release and updates the Loom Hub catalog. Add a `## [x.y.z]` section to `CHANGELOG.md` before tagging: it becomes the release notes.

## License of contributions

By submitting a contribution you agree that it is licensed under the same terms as this project (see [LICENSE](LICENSE)).
