import {
  CurriculumBlock,
  CurriculumSubBlock,
  LearningMethodology,
  SubBlockLessonContent,
  TutorMessage,
  TutorScope,
} from '../types';
import { GROQ_API_ENDPOINT } from './groqEvaluator';

export type GroqTutorErrorCode =
  | 'missing_key'
  | 'invalid_key'
  | 'rate_limited'
  | 'network_error'
  | 'aborted'
  | 'api_error';

export type GroqTutorOutcome =
  | { ok: true; reply: string }
  | { ok: false; code: GroqTutorErrorCode; error: string };

interface BuildTutorContextParams {
  block: CurriculumBlock;
  subBlock: CurriculumSubBlock;
  activeMode: LearningMethodology;
  lessonContent?: SubBlockLessonContent | null;
  scope: TutorScope;
}

function clipText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1)}…`;
}

function isOpenAiOssModel(model: string): boolean {
  return model.startsWith('openai/gpt-oss');
}

export function buildTutorContextSummary({
  block,
  subBlock,
  activeMode,
  lessonContent,
  scope,
}: BuildTutorContextParams): string {
  const lines: string[] = [
    `Active Block: Block ${block.order} — ${block.title}`,
    `Active Sub-Block: ${subBlock.id} — ${subBlock.title} (Learning mode: ${subBlock.learningMode}, currently viewing: ${activeMode.toUpperCase()})`,
    `Context Scope: ${scope === 'block' ? 'Whole Block overview + active sub-block details' : 'Focused on active sub-block'}`,
    '',
  ];

  if (scope === 'block') {
    lines.push(`All Sub-Blocks in Block ${block.order}:`);
    for (const sb of block.subBlocks) {
      const topicNames = sb.topics.map((t) => t.title).join('; ');
      lines.push(
        `- ${sb.id} ${sb.title} (${sb.learningMode}): ${clipText(topicNames, 260)}`
      );
    }
    lines.push('');
  }

  lines.push(`Topics in ${subBlock.id}:`);
  for (const topic of subBlock.topics) {
    lines.push(
      `- ${topic.group ? `${topic.group}: ` : ''}${topic.title}`
    );
  }

  if (lessonContent?.fpt) {
    lines.push('', 'FPT Lesson Highlights:');
    if (lessonContent.fpt.introduction?.summaryMarkdown) {
      lines.push(
        `Summary: ${clipText(lessonContent.fpt.introduction.summaryMarkdown, 450)}`
      );
    } else if (lessonContent.fpt.overviewMarkdown) {
      lines.push(
        `Overview: ${clipText(lessonContent.fpt.overviewMarkdown, 450)}`
      );
    }

    if (lessonContent.fpt.topicSections?.length) {
      for (const sec of lessonContent.fpt.topicSections.slice(0, 8)) {
        const snippetTitles = (sec.codeExamples ?? [])
          .map((ex) => ex.snippet.title)
          .join(', ');
        lines.push(
          `- ${sec.title}: ${clipText(sec.centralIdeaSummary || sec.conceptAndMechanismMarkdown, 260)}${snippetTitles ? ` [Code examples: ${snippetTitles}]` : ''}`
        );
      }
    }

    if (lessonContent.fpt.questions.length > 0) {
      lines.push('', 'FPT Knowledge Check Prompts (for reference if student asks):');
      for (const q of lessonContent.fpt.questions.slice(0, 6)) {
        lines.push(`- (${q.focusArea ?? q.id}): ${clipText(q.prompt, 220)}`);
      }
    }
  }

  if (lessonContent?.recipe) {
    const r = lessonContent.recipe;
    lines.push(
      '',
      'Recipe Mode Highlights:',
      `Purpose: ${clipText(r.purposeMarkdown, 320)}`,
      `Core APIs: ${clipText(r.coreApisMarkdown, 360)}`,
      `Steps: ${r.workflowSteps.map((s) => `${s.stepNumber}. ${s.title}`).join(' | ')}`,
      `Common Mistakes: ${r.commonMistakes.map((m) => m.mistake).join('; ')}`,
      `Practical Exercise (${r.exercise.title}): ${clipText(r.exercise.instructionsMarkdown, 320)}`
    );
  }

  if (lessonContent?.syntax) {
    const s = lessonContent.syntax;
    lines.push(
      '',
      'Syntax Mode Highlights:',
      `Reference: ${clipText(s.referenceMarkdown, 320)}`,
      `Quick Exercise (${s.quickExercise.title}): ${clipText(s.quickExercise.promptMarkdown, 260)}`
    );
  }

  return lines.join('\n');
}

function buildTutorSystemPrompt(contextSummary: string): string {
  return [
    'You are a concise, friendly backend engineering study tutor inside Backend Forge.',
    'Help the student understand what they are reading or applying in plain, everyday words.',
    '',
    'RULES:',
    '1. Answer ONLY what the student actually asked. Stay focused, direct, and concise.',
    '2. Do NOT add extra code examples, extra analogies, bonus follow-up sections, or tangential topics unless the student specifically asks for an example or one is strictly needed to answer their question.',
    '3. If the student highlighted a specific excerpt from the lesson, focus your answer directly on explaining or debugging that highlighted part.',
    '4. When the student asks about an FPT knowledge-check question or a Recipe/Syntax exercise:',
    '   - By default, give a brief guiding hint without spoiling the final answer.',
    '   - HOWEVER, if the student explicitly asks for the direct answer, full solution, or exact answer, provide the complete, clear answer right away.',
    '5. Stay grounded in the active Block / Sub-Block context below.',
    '',
    'ACTIVE LESSON CONTEXT:',
    contextSummary,
  ].join('\n');
}

export async function askStudyTutorWithGroq(params: {
  apiKey: string;
  model: string;
  contextSummary: string;
  history: TutorMessage[];
  userQuestion: string;
  focusedExcerpt?: string;
  signal?: AbortSignal;
}): Promise<GroqTutorOutcome> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    return {
      ok: false,
      code: 'missing_key',
      error:
        'Add your Groq API key in Settings to ask the Study Tutor questions.',
    };
  }

  // Keep recent 10 turns to stay fast and light on Groq rate limits
  const recentMessages = params.history.slice(-10).map((msg) => ({
    role: msg.role,
    content: msg.focusedExcerpt
      ? `[Focused excerpt: "${msg.focusedExcerpt}"]\n${msg.content}`
      : msg.content,
  }));

  const trimmedExcerpt = params.focusedExcerpt?.trim();
  const formattedQuestion = trimmedExcerpt
    ? `Focused excerpt from lesson:\n"""\n${trimmedExcerpt}\n"""\n\nQuestion: ${params.userQuestion.trim()}`
    : params.userQuestion.trim();

  let response: Response;
  try {
    response = await fetch(GROQ_API_ENDPOINT, {
      method: 'POST',
      signal: params.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      },
      body: JSON.stringify({
        model: params.model,
        temperature: 0.25,
        ...(isOpenAiOssModel(params.model)
          ? { reasoning_effort: 'low', max_completion_tokens: 1500 }
          : { max_tokens: 1024 }),
        messages: [
          {
            role: 'system',
            content: buildTutorSystemPrompt(params.contextSummary),
          },
          ...recentMessages,
          { role: 'user', content: formattedQuestion },
        ],
      }),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, code: 'aborted', error: 'Request cancelled.' };
    }
    return {
      ok: false,
      code: 'network_error',
      error:
        'Could not reach Groq right now. Check your connection and try sending again.',
    };
  }

  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      code: 'invalid_key',
      error:
        'Groq rejected your API key. Open Settings to check or replace it.',
    };
  }

  if (response.status === 429) {
    return {
      ok: false,
      code: 'rate_limited',
      error:
        'Groq rate limit reached for a moment. Wait a few seconds and retry.',
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      code: 'api_error',
      error: `Groq returned HTTP ${response.status}. Please try again shortly.`,
    };
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return {
      ok: false,
      code: 'api_error',
      error: 'Received an unexpected non-JSON reply from Groq.',
    };
  }

  const rawReply = (
    data as { choices?: Array<{ message?: { content?: string } }> }
  )?.choices?.[0]?.message?.content;

  if (!rawReply || typeof rawReply !== 'string') {
    return {
      ok: false,
      code: 'api_error',
      error: 'Groq returned an empty reply. Please try asking again.',
    };
  }

  const cleanReply = rawReply
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

  if (!cleanReply) {
    return {
      ok: false,
      code: 'api_error',
      error: 'Groq returned an empty reply. Please try asking again.',
    };
  }

  return { ok: true, reply: cleanReply };
}
