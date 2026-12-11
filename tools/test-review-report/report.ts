#!/usr/bin/env node
/**
 * Test Review Report seed (TEST_PLAN §9, plan M6-T10). See README.md.
 */
import { main } from './src/cli.ts';

process.exitCode = main(process.argv.slice(2), process.env);
