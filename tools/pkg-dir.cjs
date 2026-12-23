// Print the directory of a DSH package from the running installation.
const path = require('node:path');
const name = process.argv[2];
if (!name) throw new Error('package name required');
const manifest = require.resolve(name + '/package.json', { paths: [process.env.DSH_INSTALL_DIR] });
console.log(path.dirname(manifest));
