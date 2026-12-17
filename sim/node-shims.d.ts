/*
 * The sim imports the browser Connection (client/net/connection.ts) and runs it in Node. It reads `location` only
 * when no url is given (the sim always gives one), so the Node-side typecheck just needs the name to exist.
 */
declare var location: { protocol: string; host: string } | undefined;
