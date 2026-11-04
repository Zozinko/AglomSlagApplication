using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AglomSlagServer.Auth;
using AglomSlagServer.Errors;
using AglomSlagServer.Types;
using AglomSlagServer.Types.Inputs;

namespace AglomGraphQL.Api.Services;

// The full calculated pair travels in a signed receipt. Saving verifies it and never invokes the DLL.
// Domain separation prevents a receipt from being used as an authentication token (or vice versa).
public sealed class AglomReceiptService(AuthOptions options)
{
    private readonly byte[] _key = HMACSHA256.HashData(Encoding.UTF8.GetBytes(options.SigningKey),
        Encoding.UTF8.GetBytes("AglomSlag/AglomCalculationReceipt/v1"));

    public string Issue(int userId, CalculateAglomInput input, AglomCalculationResult result)
    {
        var payload = JsonSerializer.SerializeToUtf8Bytes(new AglomReceipt(1, userId, input, result));
        return Convert.ToBase64String(payload) + "." + Convert.ToBase64String(HMACSHA256.HashData(_key, payload));
    }

    public AglomReceipt Verify(string receipt, int userId, CalculateAglomInput input)
    {
        if (string.IsNullOrWhiteSpace(receipt)) throw InvalidReceipt();
        AglomReceipt snapshot;
        try
        {
            var parts = receipt.Split('.');
            if (parts.Length != 2) throw InvalidReceipt();
            var payload = Convert.FromBase64String(parts[0]);
            var signature = Convert.FromBase64String(parts[1]);
            if (!CryptographicOperations.FixedTimeEquals(signature, HMACSHA256.HashData(_key, payload)))
                throw InvalidReceipt();
            snapshot = JsonSerializer.Deserialize<AglomReceipt>(payload) ?? throw InvalidReceipt();
        }
        catch (Exception exception) when (exception is FormatException or JsonException or ArgumentException)
        {
            throw InvalidReceipt();
        }
        if (snapshot.Version != 1 || snapshot.UserId != userId || snapshot.Input is null || snapshot.Result is null)
            throw InvalidReceipt();
        // Same DTO serialization ignores legacy ownership/preset flags and compares every actual DLL input.
        if (JsonSerializer.Serialize(snapshot.Input) != JsonSerializer.Serialize(input))
            throw new ApiException(PublicErrorCodes.ValidationFailed,
                "Входные параметры изменились после расчёта. Выполните новый расчёт перед сохранением.");
        return snapshot;
    }

    private static ApiException InvalidReceipt() => new(PublicErrorCodes.ValidationFailed,
        "Подтверждение расчёта недействительно. Выполните расчёт для текущего пользователя заново.");
}

public sealed record AglomReceipt(int Version, int UserId, CalculateAglomInput Input, AglomCalculationResult Result);
