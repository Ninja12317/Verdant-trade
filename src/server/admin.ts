import * as ops from '../lib/firestore-ops'

export const getAdminOverview = () => ops.getAdminOverview()
export const adminList = ({ data }: { data: { kind: string; q?: string } }) => ops.adminList(data)
export const adminAction = ({
  data,
}: {
  data: {
    action: string
    id?: number | string
    userId?: string
    payload?: Record<string, unknown>
  }
}) => ops.adminAction(data)
