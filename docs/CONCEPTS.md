# Norn concepts

## Version

Norn's version is one line in `engine/VERSION`, in semver form (`major.minor.patch`). `norn version` (or `norn --version`) prints it with the checkout's short commit sha and commit date. The dashboard shows it as `v<version>` at the top right of the header, right of the cog. The hover text gives the sha and date. The dashboard shows the code it started with, so after a pull it marks "update" until you restart it.

- **Patch** (`0.1.0` to `0.1.1`): a fix with nothing new to learn. Only the owner bumps it, for a fix they want to name (one another home must pull). Lanes leave it alone, because the sha already tells two checkouts apart.
- **Minor** (`0.1.0` to `0.2.0`): a feature the owner can see or use: a page, a command, a setting, a new behaviour. The lane that ships it bumps minor in its own pull request. Any other change leaves `engine/VERSION` alone.
- **Major**: `0` while Norn is a beta and its formats (records, policy, state files) may still change without a migration. `1.0.0` is the owner's call, the day those formats are promised to stay readable.

Norn has no tag and no release step, and nothing bumps the version automatically. The pull request that changes `engine/VERSION` is the release.
