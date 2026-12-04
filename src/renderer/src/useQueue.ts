import { useEffect, useState } from 'react'
import type { Job } from '@shared/types'

/** Live view of the shared job queue. */
export function useQueue(): Job[] {
  const [jobs, setJobs] = useState<Job[]>([])
  useEffect(() => {
    void window.cuebind.queue.list().then(setJobs)
    return window.cuebind.queue.onUpdate(setJobs)
  }, [])
  return jobs
}
