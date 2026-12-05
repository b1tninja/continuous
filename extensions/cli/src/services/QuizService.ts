import { EventEmitter } from "events";

/**Types */
export interface QuizQuestion {
  question: string;
  options?: string[];
  defaultAnswer?: string;
}

export interface PendingQuestion extends QuizQuestion {
  requestId: string;
  timestamp: number;
}

export interface QuizAnswer {
  requestId: string;
  answer: string;
  isCustomAnswer: boolean;
}

export interface QuizServiceState {
  pendingQuestion: PendingQuestion | null;
}

export interface QuestionRequestedEvent {
  requestId: string;
  question: QuizQuestion;
}

export interface QuestionAnsweredEvent {
  requestId: string;
  answer: string;
  isCustomAnswer: boolean;
}

/**Quiz service */
export class QuizService extends EventEmitter {
  private pendingRequests = new Map<
    string,
    {
      question: QuizQuestion;
      resolve: (answer: string) => void;
    }
  >();

  private currentState: QuizServiceState = {
    pendingQuestion: null,
  };

  /**set a pending question to be answered and return a promise that resolves when the question is answered */
  async askQuestion(
    question: QuizQuestion,
    /**
     * When it aborts the question is withdrawn: the prompt closes (the same
     * `questionAnswered` event as an answer) and the promise resolves with an
     * empty answer, which the caller reads as "nobody answered" by looking at
     * the signal.
     */
    signal?: AbortSignal,
  ): Promise<string> {
    const requestId = `quiz-${Date.now()}`;

    return new Promise<string>((resolve) => {
      if (signal?.aborted) {
        resolve("");
        return;
      }
      signal?.addEventListener(
        "abort",
        () => this.answerQuestion(requestId, ""),
        { once: true },
      );
      const pendingQuestion: PendingQuestion = {
        ...question,
        requestId,
        timestamp: Date.now(),
      };

      this.pendingRequests.set(requestId, {
        question,
        resolve,
      });

      this.currentState.pendingQuestion = pendingQuestion;

      const event: QuestionRequestedEvent = {
        requestId,
        question,
      };

      this.emit("questionRequested", event);
    });
  }

  /**answer the pending question request and resolve the answer */
  answerQuestion(
    requestId: string,
    answer: string,
    isCustomAnswer = false,
  ): boolean {
    const pending = this.pendingRequests.get(requestId);
    if (!pending) {
      return false;
    }

    this.pendingRequests.delete(requestId);
    this.currentState.pendingQuestion = null;

    const event: QuestionAnsweredEvent = {
      requestId,
      answer,
      isCustomAnswer,
    };

    this.emit("questionAnswered", event);
    pending.resolve(answer);

    return true;
  }

  async initialize(): Promise<QuizServiceState> {
    this.currentState = {
      pendingQuestion: null,
    };
    this.pendingRequests.clear();
    return this.currentState;
  }
}

export const quizService = new QuizService();
