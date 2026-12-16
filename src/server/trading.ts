import * as ops from '../lib/firestore-ops'

export const placeOrder = ({
  data,
}: {
  data: { symbol: string; side: 'buy' | 'sell'; type: 'market' | 'limit'; qty: number; price?: number; demo: boolean }
}) => ops.placeOrder(data)

export const cancelOrder = ({ data }: { data: { id: string | number } }) => ops.cancelOrder(data)

export const getTradingState = ({ data }: { data: { symbol: string; demo: boolean } }) => ops.getTradingState(data)

export const getBots = () => ops.getBots()

export const createBot = ({
  data,
}: {
  data: {
    name: string
    strategy: 'grid' | 'dca' | 'ai' | 'trend'
    risk: 'conservative' | 'balanced' | 'advanced'
    pair: string
    capital: number
    demo: boolean
    config?: Record<string, string | number>
  }
}) => ops.createBot(data)

export const controlBot = ({ data }: { data: { id: string | number; action: 'pause' | 'resume' | 'stop' } }) =>
  ops.controlBot(data)
