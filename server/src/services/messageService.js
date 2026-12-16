const mongoose = require('mongoose');
const Chat = require('../models/chat.model');
const Message = require('../models/message.model');
const HttpError = require('../utils/httpError');
const { toMessageDto } = require('../utils/messageDto');
const { emitToUser, isOnline } = require('../socket/realtime');
const { findChatFor, isId, otherParticipant } = require('../utils/chatAccess');

const STATUS_RANK = { sent: 0, delivered: 1, read: 2 };
const EMOJI_RE = /^[\p{Extended_Pictographic}\u2600-\u27BF](?:\uFE0F|[\u{1F3FB}-\u{1F3FF}]|\u200D[\p{Extended_Pictographic}\u2600-\u27BF])*$/u;

const isValidReactionEmoji = (emoji) => typeof emoji === 'string' && emoji.length > 0 && emoji.length <= 16 && EMOJI_RE.test(emoji);

/**
 * Saves a message and delivers it live.
 *  - `id`: the id the sender's app made up, so the sender, the database and the receiver all use the same one (and a retry
 *    of the same message can't be saved twice)
 *  - the sender's other open apps get `messageSent` (the sending app uses it to show the first tick),
 *    the receiver's apps get `newMessageReceived`
 */
const createMessage = async ({ chat, senderId, id, content = '', attachments = [] }) => {
	const _id = id && mongoose.isValidObjectId(id) ? new mongoose.Types.ObjectId(id) : new mongoose.Types.ObjectId();

	let message = await Message.findById(_id);
	if (message) {
		// A retry of a message that was already saved: nothing new to store, tell the sender again
		if (String(message.sender) !== String(senderId)) throw new Error('Message id already used');
	} else {
		message = await Message.create({ _id, chat: chat._id, sender: senderId, content, attachments });
		await Chat.updateOne({ _id: chat._id }, { $set: { lastActivityAt: message.createdAt } });
	}

	const dto = toMessageDto(message);
	const receiverId = otherParticipant(chat, senderId);
	emitToUser(senderId, 'messageSent', dto);
	emitToUser(receiverId, 'newMessageReceived', dto);
	return { message, dto };
};

/** Moves messages forward to `status` (never backwards) and tells their senders. Returns the ids that changed. */
const advanceStatus = async ({ chatId, receiverId, messageIds, status }) => {
	const filter = {
		chat: chatId,
		sender: { $ne: receiverId },
		status: { $in: Object.keys(STATUS_RANK).filter((s) => STATUS_RANK[s] < STATUS_RANK[status]) },
	};
	if (messageIds) filter._id = { $in: messageIds.filter((id) => mongoose.isValidObjectId(id)) };

	const rows = await Message.find(filter, { _id: 1, sender: 1 }).lean();
	if (!rows.length) return [];
	await Message.updateMany({ _id: { $in: rows.map((r) => r._id) } }, { $set: { status } });

	const bySender = new Map();
	for (const row of rows) {
		const key = String(row.sender);
		bySender.set(key, [...(bySender.get(key) || []), String(row._id)]);
	}
	for (const [senderId, ids] of bySender) {
		emitToUser(senderId, 'messages_status', { chatId: String(chatId), messageIds: ids, status });
	}
	return rows.map((r) => String(r._id));
};

/**
 * Adds, switches, or removes a user's reaction on a message and broadcasts `messageReactionUpdated`
 * to both participants so every open tab/device stays in sync.
 */
const setMessageReaction = async ({ messageId, userId, emoji, removeOnly = false }) => {
	if (!isId(messageId)) throw new HttpError(400, 'Invalid message id');
	const existing = await Message.findById(messageId, { _id: 1, chat: 1 }).lean();
	if (!existing) throw new HttpError(404, 'Message not found');
	const chat = await findChatFor(existing.chat, userId);
	if (!chat) throw new HttpError(404, 'Message not found');

	const normalized = typeof emoji === 'string' ? emoji.trim() : '';
	const shouldRemove = removeOnly || emoji === null || normalized === '';
	if (!shouldRemove && !isValidReactionEmoji(normalized)) {
		throw new HttpError(400, 'Invalid reaction emoji');
	}

	const userObjId = new mongoose.Types.ObjectId(String(userId));
	const updated = shouldRemove
		? await Message.findOneAndUpdate({ _id: existing._id }, { $pull: { reactions: { user: userObjId } } }, { new: true }).lean()
		: await Message.findOneAndUpdate(
				{ _id: existing._id },
				[
					{
						$set: {
							reactions: {
								$let: {
									vars: {
										others: {
											$filter: {
												input: { $ifNull: ['$reactions', []] },
												as: 'r',
												cond: { $ne: ['$$r.user', userObjId] },
											},
										},
										hadSame: {
											$anyElementTrue: {
												$map: {
													input: { $ifNull: ['$reactions', []] },
													as: 'r',
													in: {
														$and: [{ $eq: ['$$r.user', userObjId] }, { $eq: ['$$r.emoji', normalized] }],
													},
												},
											},
										},
									},
									in: {
										$cond: ['$$hadSame', '$$others', { $concatArrays: ['$$others', [{ user: userObjId, emoji: normalized }]] }],
									},
								},
							},
						},
					},
				],
				{ new: true }
			).lean();

	const reactions = toMessageDto(updated).reactions;
	const payload = { chatId: String(chat._id), messageId: String(existing._id), reactions };
	const partnerId = otherParticipant(chat, userId);
	emitToUser(userId, 'messageReactionUpdated', payload);
	if (partnerId) emitToUser(partnerId, 'messageReactionUpdated', payload);
	return payload;
};

module.exports = { createMessage, advanceStatus, setMessageReaction, isValidReactionEmoji, isOnline };
