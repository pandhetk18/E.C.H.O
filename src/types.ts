export type LanguageTag = 'English' | 'Hindi' | 'Hinglish';

export interface TranscriptSegment {
  id: string;
  timestampSeconds: number;
  timestampLabel: string;
  speaker: string;
  speakerRole: string;
  language: LanguageTag;
  text: string;
}

export interface DecisionItem {
  id: string;
  title: string;
  status: 'final' | 'superseded';
  isReversal: boolean;
  earlierProposal?: string;
  earlierQuote?: string;
  earlierSpeaker?: string;
  earlierTimestampSeconds?: number;
  earlierTimestampLabel?: string;
  quote: string;
  speaker: string;
  timestampSeconds: number;
  timestampLabel: string;
  resolvedDate?: string;
  relativeDatePhrase?: string;
  confidence: number;
  needsReview: boolean;
}

export type TaskStatus = 'Open' | 'In progress' | 'Done';

export interface ActionItem {
  id: string;
  task: string;
  owner: string;
  deadlinePhrase: string;
  deadlineDate: string;
  status: TaskStatus;
  quote: string;
  speaker: string;
  timestampSeconds: number;
  timestampLabel: string;
  confidence: number;
  needsReview: boolean;
}

export interface OpenQuestion {
  id: string;
  question: string;
  context: string;
  status: 'Unresolved' | 'Resolved';
  quote: string;
  speaker: string;
  timestampSeconds: number;
  timestampLabel: string;
  confidence: number;
  needsReview: boolean;
}

export interface ReviewItem {
  id: string;
  itemType: 'decision' | 'action' | 'question';
  title: string;
  reason: string;
  quote: string;
  speaker: string;
  timestampSeconds: number;
  timestampLabel: string;
  confidence: number;
  metaPrimary?: string;
  metaSecondary?: string;
  resolvedDate?: string;
  relativeDatePhrase?: string;
  decisionRefId?: string;
  actionRefId?: string;
  questionRefId?: string;
  resolution?: 'pending' | 'confirmed' | 'rejected';
}

export interface CrossMeetingContradiction {
  id: string;
  category: 'ownership_change' | 'deadline_shift' | 'decision_reversal' | 'scope_conflict';
  severity: 'high' | 'medium';
  summary: string;
  detail: string;
  meeting1Id: string;
  meeting1Title: string;
  meeting1Quote: string;
  meeting1Speaker: string;
  meeting1TimestampSeconds: number;
  meeting1TimestampLabel: string;
  meeting2Id: string;
  meeting2Title: string;
  meeting2Quote: string;
  meeting2Speaker: string;
  meeting2TimestampSeconds: number;
  meeting2TimestampLabel: string;
  confidence: number;
}

export interface DispatchReceipt {
  id: string;
  channel: 'email' | 'whatsapp';
  owner: string;
  recipient: string;
  meetingId: string;
  meetingTitle: string;
  sentAt: string;
  messagePreview: string;
  tasks: Array<{
    id: string;
    task: string;
    deadlineDate: string;
    timestampLabel: string;
    quote: string;
  }>;
}

export interface MeetingRecord {
  id: string;
  title: string;
  meetingDate: string; // YYYY-MM-DD
  durationLabel: string;
  durationSeconds: number;
  speakers: string[];
  languagesDetected: LanguageTag[];
  isDemo?: boolean;
  audioUrl?: string;
  fileName?: string;
  fileSizeBytes?: number;
  transcript: TranscriptSegment[];
  decisions: DecisionItem[];
  actionItems: ActionItem[];
  openQuestions: OpenQuestion[];
  reviewQueue: ReviewItem[];
  suppressedNoEvidenceCount: number;
  createdAt: string;
}

export type WorkspacePage =
  | 'dashboard'
  | 'transcript'
  | 'decisions'
  | 'tasks'
  | 'questions'
  | 'review'
  | 'memory';
