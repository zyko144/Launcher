using System.Text;

namespace Launcher.Core.Vdf;

/// <summary>
/// Nœud du format texte KeyValues de Valve (fichiers .vdf) : soit une valeur, soit un bloc d'enfants.
/// Les clés peuvent se répéter (plusieurs "group" dans une config manette), d'où une liste.
/// </summary>
public sealed class KvNode
{
    public KvNode(string key, string? value = null)
    {
        Key = key;
        Value = value;
    }

    public string Key { get; }
    public string? Value { get; }
    public List<KvNode> Children { get; } = [];
    public bool IsBlock => Value is null;

    public IEnumerable<KvNode> All(string key) =>
        Children.Where(c => string.Equals(c.Key, key, StringComparison.OrdinalIgnoreCase));

    public KvNode? Child(string key) => All(key).FirstOrDefault();

    public string? Get(string key) => Child(key)?.Value;
}

/// <summary>Lecteur tolérant du format KeyValues texte : guillemets, accolades, commentaires //, conditions [$WIN32] ignorées.</summary>
public static class KeyValues
{
    public static KvNode Parse(string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        var root = new KvNode("");
        var stack = new Stack<KvNode>();
        stack.Push(root);
        int i = 0;
        string? pendingKey = null;

        while (true)
        {
            var token = Next(text, ref i, out bool quoted);
            if (token is null) break;

            if (!quoted && token == "{")
            {
                var block = new KvNode(pendingKey ?? throw new FormatException($"Accolade ouvrante sans clé (position {i})."));
                stack.Peek().Children.Add(block);
                stack.Push(block);
                pendingKey = null;
            }
            else if (!quoted && token == "}")
            {
                if (pendingKey is not null) throw new FormatException($"Clé « {pendingKey} » sans valeur (position {i}).");
                if (stack.Count == 1) throw new FormatException($"Accolade fermante en trop (position {i}).");
                stack.Pop();
            }
            else if (!quoted && token.StartsWith('[') && token.EndsWith(']'))
            {
                // Condition de plateforme ([$WIN32]) : sans effet ici.
            }
            else if (pendingKey is null)
            {
                pendingKey = token;
            }
            else
            {
                stack.Peek().Children.Add(new KvNode(pendingKey, token));
                pendingKey = null;
            }
        }

        if (stack.Count != 1) throw new FormatException("Bloc non refermé en fin de fichier.");
        if (pendingKey is not null) throw new FormatException($"Clé « {pendingKey} » sans valeur en fin de fichier.");
        return root;
    }

    private static string? Next(string s, ref int i, out bool quoted)
    {
        quoted = false;
        while (i < s.Length)
        {
            char c = s[i];
            if (char.IsWhiteSpace(c)) { i++; continue; }
            if (c == '/' && i + 1 < s.Length && s[i + 1] == '/')
            {
                while (i < s.Length && s[i] != '\n') i++;
                continue;
            }
            break;
        }
        if (i >= s.Length) return null;

        if (s[i] == '{' || s[i] == '}')
            return s[i++].ToString();

        var sb = new StringBuilder();
        if (s[i] == '"')
        {
            quoted = true;
            i++;
            while (i < s.Length && s[i] != '"')
            {
                if (s[i] == '\\' && i + 1 < s.Length)
                {
                    char e = s[i + 1];
                    sb.Append(e switch { 'n' => '\n', 't' => '\t', _ => e });
                    i += 2;
                    continue;
                }
                sb.Append(s[i++]);
            }
            if (i >= s.Length) throw new FormatException("Guillemet non refermé.");
            i++;
            return sb.ToString();
        }

        while (i < s.Length && !char.IsWhiteSpace(s[i]) && s[i] != '{' && s[i] != '}' && s[i] != '"')
            sb.Append(s[i++]);
        return sb.ToString();
    }
}
