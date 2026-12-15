import { pgTable, serial, text, timestamp, jsonb, integer, varchar, boolean } from "drizzle-orm/pg-core";

export const matchAnalyses = pgTable("match_analyses", {
  id: serial("id").primaryKey(),
  homeTeam: varchar("home_team", { length: 255 }).notNull(),
  awayTeam: varchar("away_team", { length: 255 }).notNull(),
  matchDate: varchar("match_date", { length: 100 }),
  league: varchar("league", { length: 255 }),
  status: varchar("status", { length: 50 }).notNull().default("pending"),
  agentLogs: jsonb("agent_logs").default([]),
  finalPrediction: text("final_prediction"),
  homeTeamData: jsonb("home_team_data"),
  awayTeamData: jsonb("away_team_data"),
  headToHead: jsonb("head_to_head"),
  surpriseData: jsonb("surprise_data"),
  predictionData: jsonb("prediction_data"),
  actualResult: jsonb("actual_result"),
  evaluation: jsonb("evaluation"),
  verifiedAt: timestamp("verified_at"),
  appVersion: varchar("app_version", { length: 20 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const agentLogs = pgTable("agent_logs", {
  id: serial("id").primaryKey(),
  analysisId: integer("analysis_id").references(() => matchAnalyses.id),
  agentName: varchar("agent_name", { length: 100 }).notNull(),
  agentEmoji: varchar("agent_emoji", { length: 10 }),
  step: varchar("step", { length: 255 }),
  content: text("content"),
  sources: jsonb("sources").default([]),
  status: varchar("status", { length: 50 }).default("running"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/** v3 Sürpriz Motoru tahminleri (keşif + tam analiz) — isabet ölçümü ve ağırlık öğrenme için. */
export const upsetPredictions = pgTable("upset_predictions", {
  id: serial("id").primaryKey(),
  homeTeam: varchar("home_team", { length: 255 }).notNull(),
  awayTeam: varchar("away_team", { length: 255 }).notNull(),
  league: varchar("league", { length: 255 }),
  matchDate: varchar("match_date", { length: 100 }),
  source: varchar("source", { length: 20 }).notNull().default("discovery"),
  analysisId: integer("analysis_id"),
  engine: jsonb("engine").notNull(),
  actualResult: jsonb("actual_result"),
  upset: boolean("upset"),
  verifiedAt: timestamp("verified_at"),
  appVersion: varchar("app_version", { length: 20 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const appSettings = pgTable("app_settings", {
  key: varchar("key", { length: 100 }).primaryKey(),
  value: jsonb("value"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
