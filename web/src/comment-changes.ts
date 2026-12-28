import type { Comment, CommentList } from '../../shared/src/api.ts';

// The comments on the page, oldest first: the newest ones, and as far back as was asked for.

const isBefore = (a: Comment, b: Comment) => (a.at === b.at ? a.id < b.id : a.at < b.at);

/** Adds one or changes it. One from further back than the page shows is left out. */
export function putComment(list: CommentList, comment: Comment): CommentList {
  const { comments, more } = list;
  if (comments.some((c) => c.id === comment.id)) {
    return { more, comments: comments.map((c) => (c.id === comment.id ? comment : c)) };
  }
  const at = comments.findIndex((c) => isBefore(comment, c));
  if (at === 0 && more) return list;
  return { more, comments: at < 0 ? [...comments, comment] : comments.toSpliced(at, 0, comment) };
}

export const removeComment = ({ comments, more }: CommentList, id: string): CommentList => ({
  more,
  comments: comments.filter((c) => c.id !== id),
});

/** The newest ones, read again. Older ones that were shown stay, unless some between them may be missing. */
export function readAgain(old: CommentList | null, newest: CommentList): CommentList {
  const [first] = newest.comments;
  if (!old || !first || !newest.more || !old.comments.some((c) => c.id === first.id)) return newest;
  return { more: old.more, comments: [...old.comments.filter((c) => isBefore(c, first)), ...newest.comments] };
}
