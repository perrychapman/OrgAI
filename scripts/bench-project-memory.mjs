import { runProjectMemoryBenchmark } from './lib/map-bench/evolution.mjs'

try {
  const report = await runProjectMemoryBenchmark()
  process.stdout.write(JSON.stringify(report, null, 2) + '\n')
  if (report.totals.failedChecks) process.exitCode = 1
} catch {
  process.stderr.write('Project memory benchmark could not complete.\n')
  process.exitCode = 1
}
