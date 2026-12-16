// `shared/crypto` names WebCrypto's key as a browser does. Node has the class and declares no name for it outside
// `node:crypto`; the DOM's types would bring `window` and everything else a server has not.
type CryptoKey = import('node:crypto').webcrypto.CryptoKey
