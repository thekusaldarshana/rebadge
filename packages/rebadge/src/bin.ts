#!/usr/bin/env node
import { runCli } from "@rebadge/cli";

const code = await runCli(process.argv.slice(2));
process.exitCode = code;
