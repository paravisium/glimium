package app.glimium;

import android.util.Base64;

import org.bouncycastle.crypto.agreement.ECDHBasicAgreement;
import org.bouncycastle.crypto.digests.SHA256Digest;
import org.bouncycastle.crypto.engines.ChaCha7539Engine;
import org.bouncycastle.crypto.generators.HKDFBytesGenerator;
import org.bouncycastle.crypto.macs.HMac;
import org.bouncycastle.crypto.params.ECDomainParameters;
import org.bouncycastle.crypto.params.ECPrivateKeyParameters;
import org.bouncycastle.crypto.params.ECPublicKeyParameters;
import org.bouncycastle.crypto.params.HKDFParameters;
import org.bouncycastle.crypto.params.KeyParameter;
import org.bouncycastle.crypto.params.ParametersWithIV;
import org.bouncycastle.jce.ECNamedCurveTable;
import org.bouncycastle.jce.spec.ECNamedCurveParameterSpec;
import org.bouncycastle.math.ec.ECPoint;
import org.json.JSONArray;
import org.json.JSONObject;

import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;

/**
 * Déchiffrement et vérification NIP-59 (gift-wrap → sceau vérifié BIP-340 → rumeur)
 * pour filtrer les offres et fins d'appel dans InboxService.
 *
 * Vérifie systématiquement :
 *  - MAC NIP-44 en temps constant (MessageDigest.isEqual) ;
 *  - ID SHA-256 et signature Schnorr BIP-340 du sceau (kind 13) ;
 *  - égalité stricte seal.pubkey == rumor.pubkey (anti-usurpation d'appelant).
 */
final class GiftWrapPeek {
    private static final byte[] NIP44_SALT = "nip44-v2".getBytes(StandardCharsets.UTF_8);
    private static final byte[] BIP340_CHALLENGE_TAG = sha256("BIP0340/challenge".getBytes(StandardCharsets.UTF_8));
    private static final int SEAL = 13;
    private static final int GIFT_WRAP = 1059;
    private static final int CALL_OFFER = 21420;
    private static final int CALL_END = 21423;

    private GiftWrapPeek() {}

    /** Pubkey vérifiée de l'appelant (hex 64) si l'enveloppe est une offre d'appel authentique, sinon null. */
    static String callerOfCallOffer(JSONObject wrap, String recipientSkHex) {
        return verifiedCallerOfKind(wrap, recipientSkHex, CALL_OFFER);
    }

    /** Pubkey vérifiée de l'expéditeur si l'enveloppe est une fin d'appel authentique, sinon null. */
    static String callerOfCallEnd(JSONObject wrap, String recipientSkHex) {
        return verifiedCallerOfKind(wrap, recipientSkHex, CALL_END);
    }

    private static String verifiedCallerOfKind(JSONObject wrap, String recipientSkHex, int expectedKind) {
        try {
            if (wrap.optInt("kind") != GIFT_WRAP) return null;
            byte[] sk = hex(recipientSkHex);
            if (sk == null) return null;
            JSONObject seal = decryptEvent(wrap, sk);
            if (seal == null || seal.optInt("kind") != SEAL) return null;
            if (!verifySealSignature(seal)) return null;
            String sealPub = seal.optString("pubkey", "").toLowerCase();
            JSONObject rumor = decryptEvent(seal, sk);
            if (rumor == null || rumor.optInt("kind") != expectedKind) return null;
            String rumorPub = rumor.optString("pubkey", "").toLowerCase();
            if (!rumorPub.matches("[0-9a-f]{64}") || !sealPub.equals(rumorPub)) return null;
            return rumorPub;
        } catch (Exception e) {
            return null;
        }
    }

    /** Vérifie l'identifiant NIP-01 et la signature Schnorr BIP-340 du sceau (kind 13). */
    static boolean verifySealSignature(JSONObject ev) {
        try {
            String id = ev.optString("id", "").toLowerCase();
            String pub = ev.optString("pubkey", "").toLowerCase();
            String sig = ev.optString("sig", "").toLowerCase();
            if (!id.matches("[0-9a-f]{64}") || !pub.matches("[0-9a-f]{64}") || !sig.matches("[0-9a-f]{128}")) {
                return false;
            }
            if (!ev.has("created_at") || !ev.has("kind") || !ev.has("content")) return false;
            long createdAt = ev.getLong("created_at");
            int kind = ev.getInt("kind");
            String content = ev.getString("content");
            JSONArray tags = ev.optJSONArray("tags");
            if (tags == null) return false;

            String canonical = canonicalEventJson(pub, createdAt, kind, tags, content);
            byte[] computedId = sha256(canonical.getBytes(StandardCharsets.UTF_8));
            byte[] claimedId = hex(id);
            if (claimedId == null || !MessageDigest.isEqual(computedId, claimedId)) return false;

            return verifyBip340(hex(pub), computedId, hexN(sig, 64));
        } catch (Exception e) {
            return false;
        }
    }

    /** Vérification Schnorr BIP-340 sur secp256k1. */
    static boolean verifyBip340(byte[] pub, byte[] msg32, byte[] sig64) {
        if (pub == null || pub.length != 32 || msg32 == null || msg32.length != 32 || sig64 == null || sig64.length != 64) {
            return false;
        }
        try {
            ECNamedCurveParameterSpec spec = ECNamedCurveTable.getParameterSpec("secp256k1");
            BigInteger p = spec.getCurve().getField().getCharacteristic();
            BigInteger n = spec.getN();
            BigInteger xPub = new BigInteger(1, pub);
            if (xPub.compareTo(p) >= 0) return false;

            byte[] compressed = new byte[33];
            compressed[0] = 0x02;
            System.arraycopy(pub, 0, compressed, 1, 32);
            ECPoint P = spec.getCurve().decodePoint(compressed).normalize();
            if (P.isInfinity() || P.getAffineYCoord().toBigInteger().testBit(0)) return false;

            byte[] rBytes = Arrays.copyOfRange(sig64, 0, 32);
            byte[] sBytes = Arrays.copyOfRange(sig64, 32, 64);
            BigInteger r = new BigInteger(1, rBytes);
            BigInteger s = new BigInteger(1, sBytes);
            if (r.compareTo(p) >= 0 || s.compareTo(n) >= 0) return false;

            SHA256Digest d = new SHA256Digest();
            d.update(BIP340_CHALLENGE_TAG, 0, BIP340_CHALLENGE_TAG.length);
            d.update(BIP340_CHALLENGE_TAG, 0, BIP340_CHALLENGE_TAG.length);
            d.update(rBytes, 0, 32);
            d.update(pub, 0, 32);
            d.update(msg32, 0, 32);
            byte[] eHash = new byte[32];
            d.doFinal(eHash, 0);
            BigInteger e = new BigInteger(1, eHash).mod(n);

            BigInteger negE = n.subtract(e).mod(n);
            ECPoint R = spec.getG().multiply(s).add(P.multiply(negE)).normalize();
            if (R.isInfinity() || R.getAffineYCoord().toBigInteger().testBit(0)) return false;
            return R.getAffineXCoord().toBigInteger().equals(r);
        } catch (Exception e) {
            return false;
        }
    }

    /** Sérialisation NIP-01 exacte (sans échapper « / » contrairement à org.json). */
    private static String canonicalEventJson(String pub, long createdAt, int kind, JSONArray tags, String content) throws Exception {
        StringBuilder sb = new StringBuilder(128 + content.length());
        sb.append("[0,");
        appendJsonString(sb, pub);
        sb.append(',').append(createdAt).append(',').append(kind).append(",[");
        for (int i = 0; i < tags.length(); i++) {
            if (i > 0) sb.append(',');
            JSONArray row = tags.getJSONArray(i);
            sb.append('[');
            for (int j = 0; j < row.length(); j++) {
                if (j > 0) sb.append(',');
                appendJsonString(sb, row.getString(j));
            }
            sb.append(']');
        }
        sb.append("],");
        appendJsonString(sb, content);
        sb.append(']');
        return sb.toString();
    }

    private static void appendJsonString(StringBuilder sb, String s) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\b': sb.append("\\b"); break;
                case '\f': sb.append("\\f"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        sb.append('"');
    }

    private static byte[] sha256(byte[] in) {
        SHA256Digest d = new SHA256Digest();
        d.update(in, 0, in.length);
        byte[] out = new byte[32];
        d.doFinal(out, 0);
        return out;
    }

    private static JSONObject decryptEvent(JSONObject ev, byte[] sk) throws Exception {
        String peer = ev.optString("pubkey", "");
        String content = ev.optString("content", "");
        if (!peer.matches("[0-9a-f]{64}") || content.isEmpty()) return null;
        byte[] conv = conversationKey(sk, peer);
        String json = nip44Decrypt(content, conv);
        return new JSONObject(json);
    }

    private static byte[] conversationKey(byte[] priv, String peerHex) throws Exception {
        ECNamedCurveParameterSpec spec = ECNamedCurveTable.getParameterSpec("secp256k1");
        ECDomainParameters domain = new ECDomainParameters(spec.getCurve(), spec.getG(), spec.getN(), spec.getH());
        ECPrivateKeyParameters privKey = new ECPrivateKeyParameters(new BigInteger(1, priv), domain);
        byte[] compressed = new byte[33];
        compressed[0] = 0x02;
        System.arraycopy(hex(peerHex), 0, compressed, 1, 32);
        ECPoint q = spec.getCurve().decodePoint(compressed);
        ECPublicKeyParameters pubKey = new ECPublicKeyParameters(q, domain);
        ECDHBasicAgreement agree = new ECDHBasicAgreement();
        agree.init(privKey);
        BigInteger shared = agree.calculateAgreement(pubKey);
        byte[] sharedX = to32(shared);
        HMac hmac = new HMac(new SHA256Digest());
        hmac.init(new KeyParameter(NIP44_SALT));
        hmac.update(sharedX, 0, sharedX.length);
        byte[] prk = new byte[hmac.getMacSize()];
        hmac.doFinal(prk, 0);
        return prk;
    }

    private static String nip44Decrypt(String payload, byte[] conversationKey) throws Exception {
        byte[] data = Base64.decode(payload, Base64.DEFAULT);
        if (data.length < 99 || data[0] != 2) throw new IllegalArgumentException("nip44");
        byte[] nonce = Arrays.copyOfRange(data, 1, 33);
        byte[] ciphertext = Arrays.copyOfRange(data, 33, data.length - 32);
        byte[] mac = Arrays.copyOfRange(data, data.length - 32, data.length);
        byte[] keys = hkdfExpand(conversationKey, nonce, 76);
        byte[] chachaKey = Arrays.copyOfRange(keys, 0, 32);
        byte[] chachaNonce = Arrays.copyOfRange(keys, 32, 44);
        byte[] hmacKey = Arrays.copyOfRange(keys, 44, 76);
        byte[] calc = hmacAad(hmacKey, ciphertext, nonce);
        if (!MessageDigest.isEqual(calc, mac)) throw new IllegalArgumentException("mac");
        byte[] padded = chacha20(chachaKey, chachaNonce, ciphertext);
        return unpad(padded);
    }

    private static byte[] hkdfExpand(byte[] prk, byte[] info, int len) {
        HKDFBytesGenerator hkdf = new HKDFBytesGenerator(new SHA256Digest());
        hkdf.init(HKDFParameters.skipExtractParameters(prk, info));
        byte[] out = new byte[len];
        hkdf.generateBytes(out, 0, len);
        return out;
    }

    private static byte[] hmacAad(byte[] key, byte[] message, byte[] aad) {
        HMac hmac = new HMac(new SHA256Digest());
        hmac.init(new KeyParameter(key));
        hmac.update(aad, 0, aad.length);
        hmac.update(message, 0, message.length);
        byte[] out = new byte[hmac.getMacSize()];
        hmac.doFinal(out, 0);
        return out;
    }

    private static byte[] chacha20(byte[] key, byte[] nonce, byte[] input) {
        ChaCha7539Engine eng = new ChaCha7539Engine();
        eng.init(false, new ParametersWithIV(new KeyParameter(key), nonce));
        byte[] out = new byte[input.length];
        eng.processBytes(input, 0, input.length, out, 0);
        return out;
    }

    private static String unpad(byte[] padded) {
        ByteBuffer bb = ByteBuffer.wrap(padded).order(ByteOrder.BIG_ENDIAN);
        int firstTwo = bb.getShort() & 0xffff;
        int unpaddedLen;
        int prefixLen;
        if (firstTwo == 0) {
            unpaddedLen = bb.getInt();
            prefixLen = 6;
        } else {
            unpaddedLen = firstTwo;
            prefixLen = 2;
        }
        if (unpaddedLen < 1 || prefixLen + unpaddedLen > padded.length) {
            throw new IllegalArgumentException("pad");
        }
        return new String(padded, prefixLen, unpaddedLen, StandardCharsets.UTF_8);
    }

    private static byte[] to32(BigInteger n) {
        byte[] raw = n.toByteArray();
        byte[] out = new byte[32];
        if (raw.length == 32) return raw;
        if (raw.length == 33 && raw[0] == 0) {
            System.arraycopy(raw, 1, out, 0, 32);
            return out;
        }
        if (raw.length > 32) {
            System.arraycopy(raw, raw.length - 32, out, 0, 32);
            return out;
        }
        System.arraycopy(raw, 0, out, 32 - raw.length, raw.length);
        return out;
    }

    private static byte[] hex(String h) {
        return hexN(h, 32);
    }

    private static byte[] hexN(String h, int bytes) {
        if (h == null || h.length() != bytes * 2) return null;
        byte[] out = new byte[bytes];
        for (int i = 0; i < bytes; i++) {
            int hi = Character.digit(h.charAt(i * 2), 16);
            int lo = Character.digit(h.charAt(i * 2 + 1), 16);
            if (hi < 0 || lo < 0) return null;
            out[i] = (byte) ((hi << 4) + lo);
        }
        return out;
    }
}
