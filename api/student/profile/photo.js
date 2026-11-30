// R417: Vercel file-system route. All identity and permission checks stay in the canonical handler.
import profileHandler from "../profile.js";
export default function handler(req, res) { return profileHandler(req, res, true); }
