import { Sparkles } from 'lucide-react';
import { Button } from './ui';
import { useNav } from '../lib/nav';
import type { ContextPart } from '../../shared/ai';

/** Opens the AI Assistant with a suggested question and context ticked. Nothing is sent until the student presses Send. */
export function AskAi({ prompt, ctx = [], subject, label = 'Ask AI', size = 'sm' }: { prompt: string; ctx?: ContextPart[]; subject?: string | null; label?: string; size?: 'sm' | 'md' }) {
  const { navigate } = useNav();
  return (
    <Button size={size as any} variant="ghost" icon={Sparkles} onClick={() => navigate('assistant', { prompt, ctx: ctx.join(','), ...(subject ? { subject } : {}) })}>
      {label}
    </Button>
  );
}
