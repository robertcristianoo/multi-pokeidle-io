// Tells whether a line written by the restock or repricer pages (in the app language: pt-BR, en or es) reports a problem
// (refused, failed, paused, below the minimum...), as opposed to routine progress. Shared by their logs and the phone notifier.
const PROBLEM_RE = /recus|falh|pausa|mínimo|minimo|não|refus|fail|paus|minimum|couldn|did not|rechaz|fall|no pude|no respond/i;
const isProblem = (line) => PROBLEM_RE.test(String(line ?? ''));

module.exports = { isProblem, PROBLEM_RE };
