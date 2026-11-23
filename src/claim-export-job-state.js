export function claimExportArtifactAvailability(job) {
  if (!job || job.status !== 'ready') return 'not_ready';
  return job.exportId === null ? 'unavailable' : 'available';
}
