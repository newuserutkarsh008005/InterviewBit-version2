import passport from "passport";
import { Strategy as GoogleStrategy, Profile, VerifyCallback } from "passport-google-oauth20";

export type GoogleProfileClaims = {
  sub: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  avatarUrl?: string;
  profileRaw: unknown;
};

export function configureGoogleProvider(options: {
  clientID: string;
  clientSecret: string;
  callbackURL: string;
  onProfile: (claims: GoogleProfileClaims) => Promise<unknown>;
}) {
  passport.use("google", new GoogleStrategy({
    clientID: options.clientID,
    clientSecret: options.clientSecret,
    callbackURL: options.callbackURL,
    scope: ["openid", "email", "profile"]
  }, async (_accessToken: string, _refreshToken: string, profile: Profile, done: VerifyCallback) => {
    try {
      const email = profile.emails?.[0]?.value;
      const avatarUrl = profile.photos?.[0]?.value;
      const result = await options.onProfile({
        sub: profile.id,
        email,
        emailVerified: profile.emails?.[0]?.verified,
        name: profile.displayName,
        avatarUrl,
        profileRaw: profile._json
      });
      done(null, result as Express.User);
    } catch (error) {
      done(error instanceof Error ? error : new Error("Google identity verification failed"));
    }
  }));
}
