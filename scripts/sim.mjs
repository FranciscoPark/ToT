/*
 * ToT simulator entry point (the sim lane): balance runs, merge, real-server play, and bots that fill seats.
 *   npm run sim -- run --seeds 100 --jobs 4
 *   npm run bots -- --room ABCD --count 5 --skill mid
 * See `npm run sim -- help`. Runs TypeScript directly through Node's type stripping, like server/main.ts.
 */
const { main } = await import('../sim/cli.ts');
process.exit(await main(process.argv.slice(2)));
