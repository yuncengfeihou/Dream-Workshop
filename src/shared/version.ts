import manifest from '../../package.json' with { type: 'json' };

// Product releases use SemVer. SQLite, JSON formats and wire protocols evolve independently.
export const RELEASE_VERSION = manifest.version;
