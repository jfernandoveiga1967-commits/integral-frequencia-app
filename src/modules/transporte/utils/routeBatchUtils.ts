import { TransporteRota } from '../types';

export const TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE = 15;

export interface RouteBatchProgressInfo {
  currentBatch: number;
  totalBatches: number;
  savedRoutes: number;
  totalRoutes: number;
  deletedRoutes: number;
  totalDeletes: number;
  label: string;
}

export interface RouteWriteBatchPlanChunk {
  batchIndex: number;
  totalBatches: number;
  rotasToSet: TransporteRota[];
  rotaIdsToDelete: string[];
  includeAudit: boolean;
}

export function chunkArrayItems<T>(
  items: T[],
  chunkSize: number = TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE
): T[][] {
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

export function buildRouteWriteBatchPlan(
  rotas: TransporteRota[],
  obsoleteIds: string[],
  chunkSize: number = TRANSPORTE_ROTAS_WRITE_BATCH_CHUNK_SIZE
): RouteWriteBatchPlanChunk[] {
  const rotaChunks = chunkArrayItems(rotas, chunkSize);
  const deleteChunks = chunkArrayItems(obsoleteIds, chunkSize);
  const totalBatches = Math.max(1, rotaChunks.length + deleteChunks.length);
  const plan: RouteWriteBatchPlanChunk[] = [];

  rotaChunks.forEach((chunk) => {
    const idx = plan.length;
    plan.push({
      batchIndex: idx,
      totalBatches,
      rotasToSet: chunk,
      rotaIdsToDelete: [],
      includeAudit: idx === totalBatches - 1,
    });
  });

  deleteChunks.forEach((chunk) => {
    const idx = plan.length;
    plan.push({
      batchIndex: idx,
      totalBatches,
      rotasToSet: [],
      rotaIdsToDelete: chunk,
      includeAudit: idx === totalBatches - 1,
    });
  });

  if (plan.length === 0) {
    plan.push({
      batchIndex: 0,
      totalBatches: 1,
      rotasToSet: [],
      rotaIdsToDelete: [],
      includeAudit: true,
    });
  }

  return plan;
}
