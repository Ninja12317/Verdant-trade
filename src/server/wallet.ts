import * as ops from '../lib/firestore-ops'

export const getDepositInfo = () => ops.getDepositInfo()
export const createDeposit = ({ data }: { data: { network: 'TRC20' | 'ERC20' | 'BEP20'; amount: number } }) =>
  ops.createDeposit(data)
export const submitDepositHash = ({ data }: { data: { id: string | number; txHash: string } }) =>
  ops.submitDepositHash(data)

export const getWithdrawInfo = () => ops.getWithdrawInfo()
export const requestWithdrawCode = (preview?: {
  amountLabel?: string
  currency?: string
  destination?: string
}) => ops.requestWithdrawCode(preview)
export const createWithdrawal = ({
  data,
}: {
  data: { network: 'TRC20' | 'ERC20' | 'BEP20'; address: string; amount: number; code: string }
}) => ops.createWithdrawal(data)

export const getInrInfo = () => ops.getInrInfo()
export const createInrDeposit = ({ data }: { data: { method: 'upi' | 'bank'; amountInr: number } }) =>
  ops.createInrDeposit(data)
export const submitInrReference = ({ data }: { data: { id: string | number; reference: string; payerName: string } }) =>
  ops.submitInrReference(data)
export const cancelInrDeposit = ({ data }: { data: { id: string | number } }) => ops.cancelInrDeposit(data)
export const createInrWithdrawal = ({
  data,
}: {
  data: {
    method: 'upi' | 'bank'
    amountInr: number
    code: string
    upiId?: string
    holder?: string
    account?: string
    ifsc?: string
    bank?: string
  }
}) => ops.createInrWithdrawal(data)

export const convertCurrency = ({ data }: { data: { from: 'INR' | 'USDT'; amount: number } }) =>
  ops.convertCurrency(data)

export const getPortfolio = () => ops.getPortfolio()
export const getLedgerHistory = ({ data }: { data: { type?: string; demo?: boolean } }) => ops.getLedgerHistory(data)
export const getPerformance = ({ data }: { data: { period: '24H' | '7D' | '30D' | '90D' | 'ALL' } }) =>
  ops.getPerformance(data)
