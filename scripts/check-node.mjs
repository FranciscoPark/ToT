/*
 * Runs before `npm install` (the "preinstall" script) and says plainly when Node is too old. The server and the scripts
 * run TypeScript directly through Node's type stripping, which is on by default from Node 22.18. Written in plain
 * syntax so even an old Node can run this file and print the message instead of a cryptic syntax error.
 */
var v = process.versions.node.split('.').map(Number);
var ok = v[0] > 22 || (v[0] === 22 && v[1] >= 18);
if (!ok) {
  console.error('\nToT needs Node.js 22.18 or newer (24 LTS recommended). You have ' + process.versions.node + '.');
  console.error('ToT는 Node.js 22.18 이상이 필요합니다(24 LTS 권장). 지금은 ' + process.versions.node + ' 입니다.');
  console.error('Download / 내려받기: https://nodejs.org/\n');
  process.exit(1);
}
