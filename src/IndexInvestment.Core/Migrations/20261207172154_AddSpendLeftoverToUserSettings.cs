using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace IndexInvestment.Core.Migrations
{
    /// <inheritdoc />
    public partial class AddSpendLeftoverToUserSettings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "SpendLeftover",
                table: "UserSettings",
                type: "INTEGER",
                nullable: false,
                defaultValue: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "SpendLeftover",
                table: "UserSettings");
        }
    }
}
