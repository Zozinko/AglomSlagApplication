namespace AglomSlagServer.Startup;

internal static class BrowserConfiguration
{
    public const string Policy = "BrowserClient";

    public static string[] Origins(IConfiguration configuration)
    {
        var origins = (configuration["CORS_ALLOWED_ORIGINS"] ?? "")
            .Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).Distinct().ToArray();
        foreach (var origin in origins)
            if (!Uri.TryCreate(origin, UriKind.Absolute, out var uri) ||
                (uri.Scheme != "http" && uri.Scheme != "https") ||
                uri.GetLeftPart(UriPartial.Authority) != origin || !string.IsNullOrEmpty(uri.UserInfo))
                throw new InvalidOperationException("CORS_ALLOWED_ORIGINS: укажите HTTP(S) origins через запятую, без пути, завершающего / и wildcard.");
        return origins;
    }
}
