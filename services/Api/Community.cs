using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

// Single-process storage alongside users.json. Only public projections leave this class.
static class Community {
    record Profile(string Id, string Email, string Name, string Bio, bool Developer) {
        public object Public() => new { Id, Name, Bio, Developer };
    }
    record Review(string App, string Author, int Stars, string Text, DateTimeOffset Updated);
    record Beta(string Id, string Owner, string Title, string Url, string? InviteHash, string[] Members);
    record State(Profile[] Profiles, Review[] Reviews, Beta[] Betas);
    record BioInput(string? Bio);
    record ReviewInput(int Stars, string? Text);
    record BetaInput(string? Title, string? Url, bool Private);
    record Invite(string? Token);

    static string Id() => Guid.NewGuid().ToString("N");
    static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
    static IResult Invalid(string message) => Results.BadRequest(new { error = message });
    static IResult Denied() => Results.Json(new { error = "Join the free developer program first." }, statusCode: 403);

    public static void Map(WebApplication app, string directory, Func<HttpContext, Session?> current,
                           Func<Task<List<AppManifest>>> catalog) {
        var path = Path.Combine(directory, "community.json");
        var state = File.Exists(path) ? JsonSerializer.Deserialize<State>(File.ReadAllText(path))! : new State([], [], []);
        var gate = new object();
        void Save(State next) {
            File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(next));
            File.Move(path + ".tmp", path, true);
            state = next;
        }
        Profile? Find(Session? s) => state.Profiles.FirstOrDefault(p => p.Email == s?.Email);
        Profile ProfileFor(Session s) => Find(s) ?? new Profile(Id(), s.Email, s.Name, "", false);
        Profile[] Upsert(Profile p) => state.Profiles.Where(x => x.Id != p.Id).Append(p).ToArray();
        object Show(Beta beta) => new {
            beta.Id, beta.Title, beta.Url, beta.Owner, isPrivate = beta.InviteHash != null
        };
        var group = app.MapGroup("/api/community");
        group.MapGet("", (HttpContext ctx) => {
            var session = current(ctx);
            lock (gate) {
                var me = Find(session);
                return Results.Ok(new {
                    me = me?.Public(),
                    profiles = state.Profiles.Select(p => p.Public()).ToArray(),
                    betas = state.Betas.Where(b => b.InviteHash == null || b.Owner == me?.Id ||
                        (me != null && b.Members.Contains(me.Id))).Select(Show).ToArray(),
                    launcherBeta = me?.Developer == true
                        ? "https://nightly.link/nuttyinc578/download.net/workflows/nightly.yml/main/download.net-launcher-v1.zip" : null
                });
            }
        });
        group.MapPost("/profile", (HttpContext ctx, BioInput input) => {
            if (current(ctx) is not {} user) return Results.Unauthorized();
            if (input.Bio is null or { Length: > 240 }) return Invalid("Use up to 240 characters.");
            lock (gate) {
                var p = ProfileFor(user) with { Bio = input.Bio.Trim() };
                Save(state with { Profiles = Upsert(p) });
                return Results.Ok(p.Public());
            }
        });
        group.MapPost("/join", (HttpContext ctx, JsonElement input) => {
            if (current(ctx) is not {} user) return Results.Unauthorized();
            lock (gate) {
                var p = ProfileFor(user) with { Developer = true };
                Save(state with { Profiles = Upsert(p) });
                return Results.Ok(p.Public());
            }
        });
        group.MapGet("/reviews/{id}", (string id) => {
            lock (gate) {
                var reviews = state.Reviews.Where(r => r.App == id).OrderByDescending(r => r.Updated)
                    .Select(r => new { r.Stars, r.Text, r.Updated, author = state.Profiles.Single(p => p.Id == r.Author).Public() });
                return Results.Ok(new { reviews = reviews.ToArray() });
            }
        });
        group.MapPost("/reviews/{id}", async (HttpContext ctx, string id, ReviewInput input) => {
            if (current(ctx) is not {} user) return Results.Unauthorized();
            if (input.Stars is < 1 or > 5 || string.IsNullOrWhiteSpace(input.Text) || input.Text.Length > 1200)
                return Invalid("Choose 1–5 stars and enter up to 1,200 characters.");
            try {
                if (!(await catalog()).Any(a => a.Id == id)) return Results.NotFound(new { error = "Unknown app." });
            } catch {
                return Results.Json(new { error = "Catalog unavailable." }, statusCode: 503);
            }
            lock (gate) {
                var author = ProfileFor(user);
                var review = new Review(id, author.Id, input.Stars, input.Text.Trim(), DateTimeOffset.UtcNow);
                var others = state.Reviews.Where(r => r.App != id || r.Author != author.Id);
                Save(state with { Profiles = Upsert(author), Reviews = others.Append(review).ToArray() });
                return Results.Ok(new { saved = true });
            }
        }).RequireRateLimiting("auth");

        // Links are external release pages, never auto-installed or added to the reviewed catalog.
        group.MapPost("/betas", (HttpContext ctx, BetaInput input) => {
            if (current(ctx) is not {} user) return Results.Unauthorized();
            lock (gate) {
                if (Find(user) is not { Developer: true } owner) return Denied();
                if (string.IsNullOrWhiteSpace(input.Title) || input.Title.Length > 80 ||
                    input.Url is not { Length: <= 400 } ||
                    !Regex.IsMatch(input.Url, @"\Ahttps://github\.com/[A-Za-z0-9_-]+/[\w.-]+/releases/tag/[\w.+-]+\z") ||
                    input.Url.Split('/').Any(part => part is "." or ".."))
                    return Invalid("Enter a title and a GitHub release page ending in /releases/tag/<tag>.");
                if (state.Betas.Count(b => b.Owner == owner.Id) >= 20) return Invalid("Remove a beta before adding another.");
                var token = input.Private ? Convert.ToHexString(RandomNumberGenerator.GetBytes(32)) : null;
                var beta = new Beta(Id(), owner.Id, input.Title.Trim(), input.Url, token == null ? null : Hash(token), []);
                Save(state with { Betas = state.Betas.Append(beta).ToArray() });
                return Results.Ok(new { beta = Show(beta), token });
            }
        });
        group.MapPost("/redeem", (HttpContext ctx, Invite input) => {
            if (current(ctx) is not {} user) return Results.Unauthorized();
            if (input.Token is not { Length: 64 }) return Invalid("Invalid invite.");
            var hash = Hash(input.Token);
            lock (gate) {
                var beta = state.Betas.SingleOrDefault(b => b.InviteHash == hash);
                if (beta == null) return Results.NotFound(new { error = "Invalid or revoked invite." });
                var member = ProfileFor(user);
                if (member.Id != beta.Owner && !beta.Members.Contains(member.Id)) {
                    var updated = beta with { Members = beta.Members.Append(member.Id).ToArray() };
                    Save(state with { Profiles = Upsert(member), Betas = state.Betas.Select(b => b == beta ? updated : b).ToArray() });
                }
                return Results.Ok(Show(beta));
            }
        }).RequireRateLimiting("auth");
        group.MapPost("/betas/{id}/remove", (HttpContext ctx, string id, JsonElement input) => {
            if (current(ctx) is not {} user) return Results.Unauthorized();
            lock (gate) {
                var owner = Find(user);
                if (!state.Betas.Any(b => b.Id == id && b.Owner == owner?.Id))
                    return Results.NotFound(new { error = "Beta not found." });
                Save(state with { Betas = state.Betas.Where(b => b.Id != id).ToArray() });
                return Results.Ok(new { removed = true });
            }
        });
    }
}
