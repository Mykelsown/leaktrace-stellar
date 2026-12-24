import activity from '../assets/activity.webp';
import check from '../assets/check.webp';
import empty from '../assets/empty.webp';
import license from '../assets/license.webp';
import owner from '../assets/owner.webp';
import partner from '../assets/partner.webp';
import prove from '../assets/prove.webp';
import register from '../assets/register.webp';
import signin from '../assets/signin.webp';

const ART = { activity, check, empty, license, owner, partner, prove, register, signin };

/** A rendered 3D object, trimmed so that it stands on whatever is below it. Decoration only: the words beside it always say the same thing. */
export function Art({ name, size = 96 }: { name: keyof typeof ART; size?: number }) {
  return <img className="art" src={ART[name]} alt="" width={size} height={size} />;
}
