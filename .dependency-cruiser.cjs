const base = require('./.dependency-cruiser.base.cjs');

module.exports = {
  ...base,
  forbidden: base.forbidden.map((rule) =>
    // Workspace imports such as @nexus/shared also resolve under packages/.
    rule.name === 'no-cross-package-relative-import'
      ? { ...rule, to: { ...rule.to, dependencyTypes: ['local'] } }
      : rule,
  ),
};
