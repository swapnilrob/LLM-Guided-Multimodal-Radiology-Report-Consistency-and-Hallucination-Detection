const os = require('os');

const cpuTimes = () =>
  os.cpus().reduce(
    (sum, { times }) => ({
      idle: sum.idle + times.idle,
      total: sum.total + times.user + times.nice + times.sys + times.idle + times.irq,
    }),
    { idle: 0, total: 0 }
  );

/** F32 — CPU use measured over a quarter of a second (works on Windows too), and memory. */
const getSystemHealth = async () => {
  const start = cpuTimes();
  await new Promise((resolve) => setTimeout(resolve, 250));
  const end = cpuTimes();
  const total = end.total - start.total;
  const memoryTotal = os.totalmem();
  const memoryUsed = memoryTotal - os.freemem();
  return {
    cpuPercent: total > 0 ? Math.round((1 - (end.idle - start.idle) / total) * 100) : 0,
    cpuCores: os.cpus().length,
    memoryUsedMB: Math.round(memoryUsed / 1024 / 1024),
    memoryTotalMB: Math.round(memoryTotal / 1024 / 1024),
    memoryPercent: Math.round((memoryUsed / memoryTotal) * 100),
    processMemoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
  };
};

module.exports = { getSystemHealth };
