'use strict';
// Tests listen on fixed ports so a failing run is easy to reproduce by hand. The parallel runner (scripts/run-tests.js)
// gives each test it runs at the same time its own TEST_PORT_OFFSET, so tests that share a base port never collide.
const OFFSET = Number(process.env.TEST_PORT_OFFSET) || 0;

/** @param {number} base the port this test uses when run on its own @returns {number} */
const port = (base) => base + OFFSET;

module.exports = { port, OFFSET };
