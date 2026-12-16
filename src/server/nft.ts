import * as ops from '../lib/firestore-ops'

export const getMarketplace = ({ data }: { data: { collection?: string; rarity?: string } }) =>
  ops.getMarketplace(data)
export const getNft = ({ data }: { data: { id: number } }) => ops.getNft(data)
export const buyNft = ({ data }: { data: { id: number } }) => ops.buyNft(data)
export const listNft = ({ data }: { data: { id: number; price: number | null } }) => ops.listNft(data)
export const getMyNfts = () => ops.getMyNfts()
