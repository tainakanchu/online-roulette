const ts = require("typescript");

// Jest 29 runs the tests in CommonJS. Transpile the published ESM build in
// isolation because the test TypeScript project excludes node_modules.
module.exports = {
  process(source, filename) {
    const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 };
    return { code: ts.transpileModule(source, { compilerOptions, fileName: filename }).outputText };
  },
};
