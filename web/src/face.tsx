import { useEffect, useState } from 'react';
import type { Named, Person } from '../../shared/src/api.ts';
import { initials } from './initials.ts';
import { link } from './live-link.ts';
import { tintOf } from './tint.ts';

type FaceProps = Named & Partial<Pick<Person, 'picture'>> & { /** Their own, in Boardom's blue. */ plain?: boolean };

/** Someone's picture, or their initials when there is none. Their name is always beside it, so it isn't read out. */
export function Face({ id, name, picture, plain = false }: FaceProps) {
  /** One that could not be shown: taken away since, or no connection. */
  const [broken, setBroken] = useState('');
  useEffect(() => {
    if (!broken) return undefined;
    // Tried again once there is a connection.
    return link.watch(() => {
      if (link.live) setBroken('');
    });
  }, [broken]);
  return (
    <span className={plain ? 'avatar' : `avatar ${tintOf(id)}`} aria-hidden="true">
      {picture && picture !== broken ? (
        <img
          src={`/api/pictures/${picture}`}
          alt=""
          onError={() => {
            setBroken(picture);
          }}
        />
      ) : (
        initials(name)
      )}
    </span>
  );
}
