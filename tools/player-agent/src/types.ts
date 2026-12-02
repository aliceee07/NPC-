export type GamePhase =
  | "login"
  | "loop_select"
  | "intro"
  | "ending"
  | "notebook"
  | "main";

export interface Affordance {
  id: string;
  kind: string;
  label: string;
  enabled: boolean;
  payload?: Record<string, unknown>;
}

export interface Observation {
  version: string;
  phase: GamePhase;
  blocking: { thinking: boolean; reason?: string };
  visible: {
    dialogue: { role: string; text: string }[];
    hints: Record<string, string | undefined>;
    scene?: { activeCharacterButton?: string };
    aiSidebarPreview?: string;
  };
  affordances: Affordance[];
}

export interface PlayerAction {
  id: string;
  payload?: Record<string, unknown>;
}

export interface PlayerDecision {
  thinking: string;
  action: PlayerAction;
  /** 本步增量摘要；runner 会追加到 history 末尾供下步阅读 */
  history_append: string;
}

export interface ExecuteResult {
  ok: boolean;
  error?: string;
  phase?: string;
}

export interface StepLog {
  step: number;
  timestamp: string;
  observation: Observation;
  /** 本步决策前已积累的玩家自写摘要 */
  playerHistoryBefore: string;
  decision: PlayerDecision;
  /** 本步追加后的完整摘要（供下步使用） */
  playerHistoryAfter: string;
  execute: ExecuteResult;
  waitForStable?: { ok: boolean; waitedMs?: number; timeout?: boolean };
}
