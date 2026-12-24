import { useFeature } from './community'

/** Is bulk send in the active workspace's plan? `plan` = the plan that unlocks it ("Team"). */
export function useBulkSendAccess(): { enabled: boolean; isLoading: boolean; plan: string } {
  const { enabled, isLoading, unlockPlan } = useFeature('bulk_send')
  return { enabled, isLoading, plan: unlockPlan }
}
