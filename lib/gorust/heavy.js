// Which command lines start a Rust or Go build, for the guard. The program that runs counts, not the same words inside a
// commit message or a search. Pure.
'use strict';
const START = String.raw`(?:^|[;&|(\n'"]|\b(?:time|exec|nohup|env|sudo|then|do|nice|caffeinate|timeout\s+\S+)\s|\b[A-Za-z_]\w*=\S*\s)\s*(?:[^\s;&|'"=]*\/)?`, NOT_HELP = String.raw`(?![^;&|\n]*\s(?:--help|-h)(?:\s|$))`;
const cargo = (subs) => new RegExp(String.raw`${START}cargo(?:\s+(?:\+\S+|-\S+)){0,4}\s+(?:${subs})(?=\s|$|[;&|)'"])${NOT_HELP}`);
module.exports = { HEAVY_CARGO: cargo('build|b|test|t|run|r|bench|install|nextest|doc|rustc'), HEAVY_CHECK: cargo('check|c|clippy|fix'), HEAVY_GO: new RegExp(String.raw`${START}go\s+(?:build|test|run|install|vet)(?=\s|$|[;&|)'"])${NOT_HELP}`) };
