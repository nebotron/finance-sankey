import { benchmarkStrategies, evaluatePlan, optimizeStrategy, realSeries, type Comparison, type PlanInputs, type PlanResult } from './retirement';

export interface WorkerRequest {
  id: number;
  inputs: PlanInputs;
}
export interface WorkerResponse {
  id: number;
  /** The inputs these results were computed for (the form may have changed since). */
  inputs: PlanInputs;
  optimized: PlanResult;
  benchmarks: Comparison[];
}

const data = realSeries();

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, inputs } = e.data;
  const strategy = optimizeStrategy(inputs, data);
  const res: WorkerResponse = { id, inputs, optimized: evaluatePlan(strategy, inputs, data), benchmarks: benchmarkStrategies(inputs, data) };
  (self as unknown as Worker).postMessage(res);
};
