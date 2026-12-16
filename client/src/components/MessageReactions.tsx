import { useEffect, useMemo, useRef } from 'react';
import type { MessageReaction } from '~/types';

export const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

interface ReactionPickerProps {
	currentEmoji?: string;
	align: 'left' | 'right';
	placement?: 'top' | 'bottom';
	onSelect: (emoji: string) => void;
	onClose: () => void;
}

/** Floating quick-reaction bar shown on hover click or touch long-press. */
export const ReactionPicker = ({ currentEmoji, align, placement = 'top', onSelect, onClose }: ReactionPickerProps) => {
	const ref = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose();
		};
		const onPointerDown = (e: PointerEvent) => {
			if (ref.current && !ref.current.contains(e.target as Node)) onClose();
		};
		window.addEventListener('keydown', onKeyDown);
		document.addEventListener('pointerdown', onPointerDown);
		return () => {
			window.removeEventListener('keydown', onKeyDown);
			document.removeEventListener('pointerdown', onPointerDown);
		};
	}, [onClose]);

	const posClass = `${placement === 'bottom' ? 'top-full mt-1.5' : 'bottom-full mb-1.5'} ${align === 'right' ? 'right-0' : 'left-0'}`;

	return (
		<div
			ref={ref}
			role='toolbar'
			aria-label='Pick a reaction'
			className={`absolute z-30 flex items-center gap-1 rounded-full border border-purple-100 bg-white px-2 py-1 shadow-lg ring-1 ring-black/5 ${posClass}`}
		>
			{REACTION_EMOJIS.map((emoji) => {
				const active = currentEmoji === emoji;
				return (
					<button
						key={emoji}
						type='button'
						aria-label={active ? `Remove ${emoji} reaction` : `React with ${emoji}`}
						aria-pressed={active}
						onClick={(e) => {
							e.stopPropagation();
							onSelect(emoji);
							onClose();
						}}
						className={`flex h-8 w-8 items-center justify-center rounded-full text-lg transition-transform hover:scale-125 focus:outline-none focus:ring-2 focus:ring-purple-300 ${
							active ? 'bg-purple-100 ring-1 ring-[#641368]/40' : 'hover:bg-gray-100'
						}`}
					>
						{emoji}
					</button>
				);
			})}
		</div>
	);
};

interface MessageReactionBarProps {
	reactions?: MessageReaction[];
	currentUserId?: string;
	align: 'left' | 'right';
	disabled?: boolean;
	onToggle: (emoji: string) => void;
}

/** Compact reaction pills shown under a message bubble, grouped by emoji with counts. */
export const MessageReactionBar = ({ reactions, currentUserId, align, disabled, onToggle }: MessageReactionBarProps) => {
	const grouped = useMemo(() => {
		if (!reactions?.length) return [];
		const map = new Map<string, { emoji: string; count: number; mine: boolean }>();
		for (const r of reactions) {
			const entry = map.get(r.emoji);
			const mine = !!currentUserId && r.user === currentUserId;
			if (entry) {
				entry.count += 1;
				if (mine) entry.mine = true;
			} else {
				map.set(r.emoji, { emoji: r.emoji, count: 1, mine });
			}
		}
		return [...map.values()];
	}, [reactions, currentUserId]);

	if (!grouped.length) return null;

	return (
		<div className={`mt-1 flex flex-wrap gap-1 ${align === 'right' ? 'justify-end' : 'justify-start'}`}>
			{grouped.map(({ emoji, count, mine }) => (
				<button
					key={emoji}
					type='button'
					disabled={disabled}
					onClick={() => onToggle(emoji)}
					aria-label={`${emoji} ${count} ${count === 1 ? 'reaction' : 'reactions'}${mine ? ' (you reacted)' : ''}`}
					aria-pressed={mine}
					title={mine ? 'Tap to remove your reaction' : 'Tap to react'}
					className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-sm transition-colors ${
						mine
							? 'border-[#641368]/40 bg-purple-50 font-semibold text-[#641368] hover:bg-purple-100'
							: 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
					}`}
				>
					<span className='leading-none'>{emoji}</span>
					<span className='text-[11px] tabular-nums leading-none'>{count}</span>
				</button>
			))}
		</div>
	);
};
