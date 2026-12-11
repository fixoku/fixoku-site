// FIXOKU R424: /api/admin/r6-custom-offers/{id} (send, cancel, edit) must exist
// as its own Vercel route; the handler reads the id from req.query.id.
export { default } from "../r6-custom-offers.js";
